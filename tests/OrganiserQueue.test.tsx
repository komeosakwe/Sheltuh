// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import OrganiserQueue from "@/components/admin/OrganiserQueue";
import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";
import type { AdminOrganiserRecord, OrganiserStatus } from "@/lib/api/types";
import type { AdminListOrganisersQuery } from "@/lib/api/admin";
import { formatDayTime } from "@/lib/format";
import { AdminOwnerProvider } from "@/components/admin/AdminSessionExpired";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { fakeUrl } from "./test-utils/fakeUrl";

vi.mock("next/navigation", async () => (await import("./test-utils/fakeUrl")).fakeNavigation);

const adminListOrganisers = vi.fn();
const adminApproveOrganiser = vi.fn();
const adminRejectOrganiser = vi.fn();
const adminSuspendOrganiser = vi.fn();
const adminAddOrganiserLogo = vi.fn();
const adminEmailForPicture = vi.fn();
const adminRemoveOrganiserLogo = vi.fn();
const adminRemoveOrganiserCover = vi.fn();
const adminRemoveOrganiserTags = vi.fn();
const adminSetEventReviewRequired = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminSetEventReviewRequired: (...args: unknown[]) => adminSetEventReviewRequired(...args),
  adminListOrganisers: (...args: unknown[]) => adminListOrganisers(...args),
  adminApproveOrganiser: (...args: unknown[]) => adminApproveOrganiser(...args),
  adminRejectOrganiser: (...args: unknown[]) => adminRejectOrganiser(...args),
  adminSuspendOrganiser: (...args: unknown[]) => adminSuspendOrganiser(...args),
  adminRemoveFeaturedVideo: vi.fn(),
  adminAddOrganiserLogo: (...args: unknown[]) => adminAddOrganiserLogo(...args),
  adminEmailForPicture: (...args: unknown[]) => adminEmailForPicture(...args),
  adminRemoveOrganiserLogo: (...args: unknown[]) => adminRemoveOrganiserLogo(...args),
  adminRemoveOrganiserCover: (...args: unknown[]) => adminRemoveOrganiserCover(...args),
  adminRemoveOrganiserTags: (...args: unknown[]) => adminRemoveOrganiserTags(...args),
}));
const fetchOrganiserLogo = vi.fn();
const fetchOrganiserCover = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  fetchOrganiserLogo: (...args: unknown[]) => fetchOrganiserLogo(...args),
  fetchOrganiserCover: (...args: unknown[]) => fetchOrganiserCover(...args),
}));

vi.mock("@/lib/image", async (original) => ({
  ...(await original<typeof import("@/lib/image")>()),
  prepareEventImage: async (file: File) => file,
}));

// jsdom has no modal dialogs: give <dialog> what a browser would.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

beforeEach(() => {
  fakeUrl.set("");
  fakeUrl.replace.mockReset();
  adminListOrganisers.mockReset();
  adminApproveOrganiser.mockReset();
  adminRejectOrganiser.mockReset();
  adminSuspendOrganiser.mockReset();
  adminAddOrganiserLogo.mockReset();
  adminEmailForPicture.mockReset();
  adminRemoveOrganiserLogo.mockReset();
  adminRemoveOrganiserCover.mockReset();
  adminRemoveOrganiserTags.mockReset();
  adminSetEventReviewRequired.mockReset();
  fetchOrganiserLogo.mockReset();
  fetchOrganiserLogo.mockResolvedValue(new Blob(["logo"], { type: "image/webp" }));
  fetchOrganiserCover.mockReset();
  fetchOrganiserCover.mockResolvedValue(new Blob(["cover"], { type: "image/webp" }));
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:logo"), revokeObjectURL: vi.fn() });
});
afterEach(cleanup);

const WARNING =
  "This unpublishes all of their events and hides their public profile. Paid tickets stay valid; refunds are handled in Stripe. They can reapply; you’ll see it under Pending.";

function organiser(id: string, overrides: Partial<AdminOrganiserRecord> = {}): AdminOrganiserRecord {
  return {
    ownerUserId: `user-${id}`,
    organiserId: id,
    displayName: `Org ${id}`,
    contactEmail: `${id}@example.com`,
    description: "Loud nights in small rooms.",
    categories: ["live-music"],
    status: "approved",
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    recentEdits: [],
    ...overrides,
  };
}

/** Lists `items` for `status`, and nothing for any other status. */
function listing(status: OrganiserStatus, items: AdminOrganiserRecord[]) {
  adminListOrganisers.mockImplementation(async (asked: AdminListOrganisersQuery) => ({
    items: asked.status === status ? items : [],
  }));
}

function renderQueue() {
  const auth = fakeAuthValue({ isAdmin: true });
  render(
    <FakeAuthProvider value={auth}>
      {/* As AdminShell does on every admin page: the admin these pages are open as. */}
      <AdminOwnerProvider>
        <OrganiserQueue />
      </AdminOwnerProvider>
    </FakeAuthProvider>,
  );
  return auth;
}

/** One row of an organiser's details ("Contact", "Links"…): its label and value. */
function detailRow(article: HTMLElement, label: string): HTMLElement {
  return within(article).getByText(label, { selector: "dt" }).parentElement!;
}

function articleOf(name: string): HTMLElement {
  const article = screen.getByRole("heading", { name }).closest("article");
  if (!article) throw new Error(`no article for ${name}`);
  return article;
}

const TAB_LABELS: Record<OrganiserStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected or suspended",
};

/** The visible result of the last action (there's also a screen-reader-only one for loads). */
function actionStatus(): HTMLElement {
  const region = document.getElementById("organisers-announcement");
  if (!region) throw new Error("no announcement region");
  return region;
}

function loadStatus(): HTMLElement {
  const region = document.getElementById("organisers-load-status");
  if (!region) throw new Error("no load status region");
  return region;
}

/** Renders the queue (pending first, listed empty) and switches to `status`. */
async function showStatus(status: Exclude<OrganiserStatus, "pending">) {
  renderQueue();
  await screen.findByText("Nothing to review");
  fireEvent.click(screen.getByRole("button", { name: TAB_LABELS[status] }));
  await waitFor(() => expect(adminListOrganisers).toHaveBeenLastCalledWith({ status }, expect.any(Function)));
}

async function showApproved() {
  await showStatus("approved");
  await screen.findByRole("heading", { name: /^Approved organisers/ });
}

async function openSuspend(name: string) {
  await screen.findByRole("heading", { name });
  fireEvent.click(within(articleOf(name)).getByRole("button", { name: "Suspend…" }));
  const dialog = await screen.findByRole("dialog", { name: `Suspend ${name}?` });
  return dialog;
}

describe("Admin organisers: statuses", () => {
  it("starts on pending applications and can reach approved and rejected organisers", async () => {
    listing("approved", [organiser("a1")]);
    renderQueue();
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
    expect(adminListOrganisers).toHaveBeenCalledWith({ status: "pending" }, expect.any(Function));
    expect(screen.getByRole("button", { name: "Pending" })).toHaveAttribute("aria-pressed", "true");
    // Pressed is filled (the Figma chip), as well as announced.
    expect(screen.getByRole("button", { name: "Pending" })).toHaveClass("bg-foreground", "text-background");

    fireEvent.click(screen.getByRole("button", { name: "Approved" }));
    expect(await screen.findByRole("heading", { name: "Org a1" })).toBeInTheDocument();
    expect(adminListOrganisers).toHaveBeenLastCalledWith({ status: "approved" }, expect.any(Function));
    expect(fakeUrl.replace).toHaveBeenLastCalledWith("/admin/organisers?status=approved", { scroll: false });
    expect(screen.getByRole("button", { name: "Approved" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Approved organisers");

    fireEvent.click(screen.getByRole("button", { name: "Rejected or suspended" }));
    expect(await screen.findByText("None yet")).toBeInTheDocument();
    expect(adminListOrganisers).toHaveBeenLastCalledWith({ status: "rejected" }, expect.any(Function));
  });

  it("shows a load failure with a way to try again", async () => {
    adminListOrganisers
      .mockRejectedValueOnce(new ApiError(500, "boom"))
      .mockResolvedValueOnce({ items: [organiser("p1", { status: "pending" })] });
    renderQueue();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load organisers.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Org p1" })).toBeInTheDocument();
  });
});

describe("Admin organisers: website and social handles", () => {
  it.each<OrganiserStatus>(["pending", "approved", "rejected"])(
    "shows the full website as text, a safe link to it, and all eight social links (%s)",
    async (status) => {
      listing(status, [
        organiser("o1", {
          status,
          websiteUrl: "https://www.northside.example/a-very/long/path?q=1#frag",
          instagramHandle: "northside.noise",
          tiktokHandle: "northside_noise",
          facebookPage: "northsidenoise",
          xHandle: "nsnoise",
          spotifyPath: "artist/4Z8W4fKeB5YxbusRsdQVPb",
          soundcloudHandle: "northside-noise",
          youtubeChannel: "@northsidenoise",
          linkedinPath: "company/northside-noise",
        }),
      ]);
      if (status === "pending") renderQueue();
      else await showStatus(status);
      await screen.findByRole("heading", { name: "Org o1" });
      const article = articleOf("Org o1");
      // Handle: their first @ username, as the Figma's row shows it.
      expect(detailRow(article, "Handle")).toHaveTextContent(/^Handle@northside\.noise$/);
      // Links: each social profile, then the website by its hostname, linked to exactly what was stored.
      const links = within(detailRow(article, "Links")).getAllByRole("link");
      expect(links.map((l) => l.textContent)).toEqual([
        "instagram.com/northside.noise (opens in a new tab)",
        "tiktok.com/@northside_noise (opens in a new tab)",
        "open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb (opens in a new tab)",
        "soundcloud.com/northside-noise (opens in a new tab)",
        "youtube.com/@northsidenoise (opens in a new tab)",
        "facebook.com/northsidenoise (opens in a new tab)",
        "x.com/nsnoise (opens in a new tab)",
        "linkedin.com/company/northside-noise (opens in a new tab)",
        "northside.example (opens in a new tab)",
      ]);
      const link = within(article).getByRole("link", { name: "northside.example (opens in a new tab)" });
      expect(link).toHaveAttribute("href", "https://www.northside.example/a-very/long/path?q=1#frag");
      for (const each of links) {
        expect(each).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
        expect(each).toHaveAttribute("target", "_blank");
      }
      expect(links[0]).toHaveAttribute("href", "https://instagram.com/northside.noise");
    },
  );

  it("says when a website or handle isn't given, and never links a non-http(s) value", async () => {
    adminListOrganisers.mockResolvedValue({
      items: [
        organiser("o1", { status: "pending", websiteUrl: "javascript:alert(1)" }),
        organiser("o2", { status: "pending" }),
      ],
    });
    renderQueue();
    await screen.findByRole("heading", { name: "Org o1" });
    const first = articleOf("Org o1");
    // Shown as text, so the admin sees it, but never as a link.
    expect(within(first).getByText("javascript:alert(1)").tagName).toBe("SPAN");
    expect(within(detailRow(first, "Links")).queryByRole("link")).toBeNull();
    expect(first.querySelector('a[href^="javascript"]')).toBeNull();
    // The contact email is a mailto link.
    expect(within(first).getByRole("link", { name: "o1@example.com" })).toHaveAttribute("href", "mailto:o1@example.com");
    const second = articleOf("Org o2");
    expect(detailRow(second, "Links")).toHaveTextContent(/^LinksNone given$/);
    // No handle given: no Handle row.
    expect(within(second).queryByText("Handle", { selector: "dt" })).toBeNull();
  });
});

describe("Admin organisers: suspending", () => {
  it("only offers Suspend… to approved organisers", async () => {
    adminListOrganisers.mockImplementation(async ({ status }: AdminListOrganisersQuery) => ({
      items: [organiser(`${status}-1`, { status })],
    }));
    renderQueue();
    await screen.findByRole("heading", { name: "Org pending-1" });
    expect(screen.queryByRole("button", { name: "Suspend…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rejected or suspended" }));
    await screen.findByRole("heading", { name: "Org rejected-1" });
    expect(screen.queryByRole("button", { name: "Suspend…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approved" }));
    await screen.findByRole("heading", { name: "Org approved-1" });
    expect(screen.getByRole("button", { name: "Suspend…" })).toBeInTheDocument();
  });

  it("opens a dialog with the warning, focused on the reason (counted to 500)", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    expect(dialog).toHaveAccessibleDescription(WARNING);
    const reason = within(dialog).getByLabelText("Reason (shown to the organiser)");
    await waitFor(() => expect(reason).toHaveFocus());
    expect(dialog).toHaveTextContent("0/500");
    fireEvent.change(reason, { target: { value: "Fake events" } });
    expect(dialog).toHaveTextContent("11/500");
  });

  it("requires a reason, and refuses one over 500 characters, without calling the API", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    const reason = within(dialog).getByLabelText("Reason (shown to the organiser)");
    const submit = within(dialog).getByRole("button", { name: "Suspend organiser" });

    submit.focus();
    fireEvent.click(submit);
    await waitFor(() => expect(reason).toHaveFocus());
    expect(reason).toHaveAttribute("aria-invalid", "true");
    expect(reason).toHaveAccessibleDescription("Enter a reason.");

    fireEvent.change(reason, { target: { value: "x".repeat(501) } });
    expect(reason).not.toHaveAttribute("aria-invalid");
    submit.focus();
    fireEvent.click(submit);
    await waitFor(() => expect(reason).toHaveFocus());
    expect(reason).toHaveAccessibleDescription(/^Keep it to 500 characters or fewer\./);
    expect(adminSuspendOrganiser).not.toHaveBeenCalled();
  });

  it("suspends: removes them from the list, announces the count and focuses the next organiser", async () => {
    listing("approved", [organiser("a1"), organiser("a2")]);
    adminSuspendOrganiser.mockResolvedValue({
      organiser: organiser("a1", { status: "rejected" }),
      eventsUnpublished: 3,
      submissionsRejected: 0,
    });
    const auth = renderQueue();
    await screen.findByText("Nothing to review");
    fireEvent.click(screen.getByRole("button", { name: "Approved" }));
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), {
      target: { value: "  Selling fake tickets  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Org a1" })).toBeNull());
    expect(adminSuspendOrganiser).toHaveBeenCalledWith("a1", "Selling fake tickets", auth.getAccessToken);
    expect(actionStatus()).toHaveTextContent("Suspended Org a1. 3 events unpublished.");
    // The dialog is closed by an effect (dialog.close()) after the commit that removed Org a1.
    // That commit came from a resolved promise, not an act()-wrapped event, so React runs the
    // effect in a later scheduler task: under load the waitFor above can resolve in between.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("heading", { name: "Org a2" })).toHaveFocus());
  });

  it("the last one suspended: the list heading takes focus; singular counts and rejected submissions are said", async () => {
    listing("approved", [organiser("a1")]);
    adminSuspendOrganiser.mockResolvedValue({
      organiser: organiser("a1", { status: "rejected" }),
      eventsUnpublished: 1,
      submissionsRejected: 2,
    });
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "Spam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));
    expect(await screen.findByText("No approved organisers")).toBeInTheDocument();
    expect(actionStatus()).toHaveTextContent(
      "Suspended Org a1. 1 event unpublished. 2 submissions rejected.",
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "Approved organisers 0" })).toHaveFocus());
    // Said once, by the status line: the heading that takes focus isn't described by it too.
    expect(actionStatus()).toHaveAttribute("role", "status");
    expect(screen.getByRole("heading", { name: "Approved organisers 0" })).not.toHaveAttribute("aria-describedby");
  });

  it("Cancel closes the dialog and returns focus to Suspend…", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Suspend…" })).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: "Org a1" })).toBeInTheDocument();
    expect(adminSuspendOrganiser).not.toHaveBeenCalled();
  });

  it("Escape (the dialog's own close) also returns focus to Suspend…, and reopening starts fresh", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "draft" } });
    (dialog as HTMLDialogElement).close();
    await waitFor(() => expect(screen.getByRole("button", { name: "Suspend…" })).toHaveFocus());
    const again = await openSuspend("Org a1");
    expect(within(again).getByLabelText("Reason (shown to the organiser)")).toHaveValue("");
  });

  it("shows the API's reason error on the field", async () => {
    listing("approved", [organiser("a1")]);
    adminSuspendOrganiser.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { reason: "Must be 500 characters or fewer." }),
    );
    await showApproved();
    const dialog = await openSuspend("Org a1");
    const reason = within(dialog).getByLabelText("Reason (shown to the organiser)");
    fireEvent.change(reason, { target: { value: "ok" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));
    await waitFor(() => expect(reason).toHaveAccessibleDescription("Must be 500 characters or fewer."));
    expect(reason).toHaveFocus();
    expect(reason).toHaveValue("ok");
  });

  it.each([
    [409, "Only an approved organiser can be suspended — this one may already have been suspended."],
    [404, "Organiser not found."],
  ])("%i: says so in the dialog; closing it takes them off the list", async (status, message) => {
    listing("approved", [organiser("a1"), organiser("a2")]);
    adminSuspendOrganiser.mockRejectedValue(new ApiError(status, message));
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "Spam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));

    const notice = await within(dialog).findByText(new RegExp(message));
    const problem = notice.closest("[tabindex='-1']") as HTMLElement;
    await waitFor(() => expect(problem).toHaveFocus());
    expect(within(dialog).queryByRole("button", { name: "Suspend organiser" })).toBeNull();
    expect(within(dialog).queryByLabelText("Reason (shown to the organiser)")).toBeNull();
    const close = within(dialog).getByRole("button", { name: "Close" });
    expect(close).toHaveAccessibleDescription(new RegExp(message));
    // Still listed until the admin has read it.
    expect(screen.getByRole("heading", { name: "Org a1" })).toBeInTheDocument();

    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Org a1" })).toBeNull());
    expect(actionStatus()).toHaveTextContent("Org a1 is no longer approved");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Org a2" })).toHaveFocus());
  });

  it("other failures stay in the dialog (described and focused) so it can be tried again", async () => {
    listing("approved", [organiser("a1")]);
    adminSuspendOrganiser
      .mockRejectedValueOnce(new ApiError(500, "Internal"))
      .mockResolvedValueOnce({
        organiser: organiser("a1", { status: "rejected" }),
        eventsUnpublished: 0,
        submissionsRejected: 0,
      });
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "Spam" } });
    const submit = within(dialog).getByRole("button", { name: "Suspend organiser" });
    fireEvent.click(submit);
    const notice = await within(dialog).findByText("Couldn’t suspend them. Try again.");
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toHaveFocus());
    expect(within(dialog).getByRole("button", { name: "Suspend organiser" })).toHaveAccessibleDescription(
      `${WARNING} Couldn’t suspend them. Try again.`,
    );
    expect(within(dialog).getByLabelText("Reason (shown to the organiser)")).toHaveValue("Spam");

    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));
    expect(await screen.findByText("No approved organisers")).toBeInTheDocument();
    expect(actionStatus()).toHaveTextContent("Suspended Org a1. 0 events unpublished.");
  });
});

describe("Admin organisers: recent profile changes", () => {
  const longBio = `${"word ".repeat(40)}end`;

  it("lists entries newest first, collapsed, with old → new per field and the takedown reason", async () => {
    listing("rejected", [
      organiser("r1", {
        status: "rejected",
        rejectionReason: "Selling fake tickets",
        recentEdits: [
          {
            kind: "suspended",
            at: "2026-09-26T09:00:00.000Z",
            changes: { status: { old: "approved", new: "rejected" } },
            reason: "Selling fake tickets",
          },
          {
            kind: "profile_edit",
            at: "2026-09-20T02:30:00.000Z",
            changes: {
              xHandle: { old: null, new: "nsnoise" },
              websiteUrl: { old: "https://old.example", new: "https://new.example" },
              description: { old: "Short.", new: longBio },
            },
          },
        ],
      }),
    ]);
    await showStatus("rejected");
    await screen.findByRole("heading", { name: "Org r1" });
    const article = articleOf("Org r1");

    const summary = within(article).getByText(/Recent changes \(2\)/);
    const details = summary.closest("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);

    const entries = within(details as HTMLElement).getAllByRole("listitem");
    expect(entries).toHaveLength(2);
    // Newest first, as the API sends them.
    expect(entries[0]).toHaveTextContent("Suspended");
    expect(entries[0]).toHaveTextContent(formatDayTime("2026-09-26T09:00:00.000Z"));
    expect(entries[0]).toHaveTextContent("Reason: Selling fake tickets");
    expect(entries[0]).toHaveTextContent(/Status\s*Before: Approved\s*After: Suspended/);
    expect(within(entries[0]).getByText(formatDayTime("2026-09-26T09:00:00.000Z"))).toHaveAttribute(
      "datetime",
      "2026-09-26T09:00:00.000Z",
    );

    expect(entries[1]).toHaveTextContent("Profile edit");
    // Melbourne time: 02:30 UTC is 12:30 pm AEST.
    expect(entries[1]).toHaveTextContent(/, 12:30 pm/);
    // In form order (bio, website, then handles), whatever order the API sent them in.
    const terms = within(entries[1])
      .getAllByRole("term")
      .map((t) => t.textContent);
    expect(terms).toEqual(["Bio", "Website", "X"]);
    expect(entries[1]).toHaveTextContent(/Website\s*Before: https:\/\/old\.example\s*After: https:\/\/new\.example/);
    expect(entries[1]).toHaveTextContent(/X\s*Before: \(none\)\s*After: @nsnoise/);
  });

  it("cuts a long value short, with a button that shows all of it", async () => {
    listing("approved", [
      organiser("a1", {
        recentEdits: [
          {
            kind: "profile_edit",
            at: "2026-09-20T02:30:00.000Z",
            changes: { description: { old: "Short.", new: longBio } },
          },
        ],
      }),
    ]);
    await showApproved();
    const article = articleOf("Org a1");
    expect(article).not.toHaveTextContent(longBio);
    const toggle = within(article).getByRole("button", { name: `Show all ${longBio.length} characters of the new Bio` });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(article).toHaveTextContent(`${longBio.slice(0, 120)}…`);
    fireEvent.click(toggle);
    expect(article).toHaveTextContent(longBio);
    expect(within(article).getByRole("button", { name: "Show less of the new Bio" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("says when there are no recent changes", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    expect(within(articleOf("Org a1")).getByText("No recent changes.")).toBeInTheDocument();
    expect(within(articleOf("Org a1")).queryByText(/Recent changes \(/)).toBeNull();
  });
});

describe("Admin organisers: reviewing applications", () => {
  it("Approve removes the application, announces it and focuses the next", async () => {
    listing("pending", [organiser("p1", { status: "pending" }), organiser("p2", { status: "pending" })]);
    adminApproveOrganiser.mockResolvedValue(organiser("p1"));
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    fireEvent.click(within(articleOf("Org p1")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Org p1" })).toBeNull());
    expect(adminApproveOrganiser).toHaveBeenCalledWith("p1", expect.any(Function));
    expect(actionStatus()).toHaveTextContent("Approved Org p1.");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Org p2" })).toHaveFocus());
  });

  it("Reject asks for a reason (focused), then rejects; failures are shown", async () => {
    listing("pending", [organiser("p1", { status: "pending" })]);
    adminRejectOrganiser
      .mockRejectedValueOnce(new ApiError(400, "Couldn’t reject that."))
      .mockResolvedValueOnce(organiser("p1", { status: "rejected" }));
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    fireEvent.click(screen.getByRole("button", { name: "Reject with a reason" }));
    const reason = screen.getByLabelText("Reason (shown to the applicant)");
    await waitFor(() => expect(reason).toHaveFocus());

    fireEvent.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(reason).toHaveAccessibleDescription("Enter a reason.");
    expect(adminRejectOrganiser).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: " Not a creative events organiser " } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t reject that.");
    expect(reason).toHaveValue(" Not a creative events organiser ");

    fireEvent.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
    expect(adminRejectOrganiser).toHaveBeenLastCalledWith(
      "p1",
      "Not a creative events organiser",
      expect.any(Function),
    );
    expect(actionStatus()).toHaveTextContent("Rejected Org p1.");
  });

  it("Cancel on a rejection returns focus to Reject", async () => {
    listing("pending", [organiser("p1", { status: "pending" })]);
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    fireEvent.click(screen.getByRole("button", { name: "Reject with a reason" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reject with a reason" })).toHaveFocus());
  });
});

/** A promise and the means to settle it from the test. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Admin organisers: a suspend in flight", () => {
  it("Escape doesn't close the dialog while Suspending…", async () => {
    listing("approved", [organiser("a1")]);
    const pending = deferred<never>();
    adminSuspendOrganiser.mockReturnValue(pending.promise);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "Spam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));
    await within(dialog).findByRole("button", { name: "Suspending…" });

    const escape = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(dialog).toHaveAttribute("open");

    pending.reject(new ApiError(500, "boom"));
    expect(await within(dialog).findByText("Couldn’t suspend them. Try again.")).toBeInTheDocument();
    // Once it's settled, Escape closes it again.
    const later = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });

  it("a failure after the dialog was forced closed is shown as an alert", async () => {
    listing("approved", [organiser("a1")]);
    const pending = deferred<never>();
    adminSuspendOrganiser.mockReturnValue(pending.promise);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "Spam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));
    await within(dialog).findByRole("button", { name: "Suspending…" });
    (dialog as HTMLDialogElement).close(); // A browser can force it (a second Escape).
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    pending.reject(new ApiError(500, "boom"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t suspend Org a1. Open Suspend… to try again.");
    expect(screen.getByRole("heading", { name: "Org a1" })).toBeInTheDocument();
  });

  it("a 409 after the dialog was forced closed takes them off the list, and says so", async () => {
    listing("approved", [organiser("a1"), organiser("a2")]);
    const pending = deferred<never>();
    adminSuspendOrganiser.mockReturnValue(pending.promise);
    await showApproved();
    const dialog = await openSuspend("Org a1");
    fireEvent.change(within(dialog).getByLabelText("Reason (shown to the organiser)"), { target: { value: "Spam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));
    await within(dialog).findByRole("button", { name: "Suspending…" });
    (dialog as HTMLDialogElement).close();

    pending.reject(new ApiError(409, "Only an approved organiser can be suspended."));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Org a1" })).toBeNull());
    expect(actionStatus()).toHaveTextContent("Org a1 is no longer approved");
  });

  it("an expired session: signs in inside the dialog, keeping the reason, then suspends", async () => {
    listing("approved", [organiser("a1")]);
    adminSuspendOrganiser.mockRejectedValueOnce(new SessionExpiredError()).mockResolvedValueOnce({
      organiser: organiser("a1", { status: "rejected" }),
      eventsUnpublished: 0,
      submissionsRejected: 0,
    });
    const auth = fakeAuthValue({ isAdmin: true, email: "admin@example.com" });
    render(
      <FakeAuthProvider value={auth}>
        <AdminOwnerProvider>
          <OrganiserQueue />
        </AdminOwnerProvider>
      </FakeAuthProvider>,
    );
    await screen.findByText("Nothing to review");
    fireEvent.click(screen.getByRole("button", { name: "Approved" }));
    const dialog = await openSuspend("Org a1");
    const reason = within(dialog).getByLabelText("Reason (shown to the organiser)");
    fireEvent.change(reason, { target: { value: "Spam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend organiser" }));

    expect(await within(dialog).findByText(/Your session has expired\. Sign in again below, then suspend them\./)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Email")).toHaveValue("admin@example.com");
    expect(reason).toHaveValue("Spam");
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith("admin@example.com", "pw", undefined));
    const submit = within(dialog).getByRole("button", { name: "Suspend organiser" });
    await waitFor(() => expect(submit).toHaveFocus());
    expect(within(dialog).queryByLabelText("Password")).toBeNull();

    fireEvent.click(submit);
    expect(await screen.findByText("No approved organisers")).toBeInTheDocument();
    expect(adminSuspendOrganiser).toHaveBeenLastCalledWith("a1", "Spam", auth.getAccessToken);
  });
});

describe("Admin organisers: rejected and suspended", () => {
  const suspendedAt = "2026-10-20T04:10:00.000Z";

  it("tells a suspended organiser from a rejected one", async () => {
    listing("rejected", [
      organiser("s1", {
        status: "rejected",
        rejectionReason: "Selling fake tickets",
        reviewedAt: suspendedAt,
        recentEdits: [
          {
            kind: "suspended",
            at: suspendedAt,
            changes: { status: { old: "approved", new: "rejected" } },
            reason: "Selling fake tickets",
          },
        ],
      }),
      organiser("r1", { status: "rejected", rejectionReason: "Not events", reviewedAt: "2026-10-01T00:00:00.000Z" }),
      // Suspended once, reapplied, and rejected later: a rejection now.
      organiser("r2", {
        status: "rejected",
        rejectionReason: "Still not events",
        reviewedAt: "2026-10-21T00:00:00.000Z",
        recentEdits: [
          {
            kind: "suspended",
            at: suspendedAt,
            changes: { status: { old: "approved", new: "rejected" } },
            reason: "Spam",
          },
        ],
      }),
    ]);
    await showStatus("rejected");
    await screen.findByRole("heading", { name: "Org s1" });

    const suspended = articleOf("Org s1");
    expect(within(suspended).getByText("Suspended", { selector: "p.eyebrow" })).toHaveClass("text-danger");
    expect(suspended).toHaveTextContent(`Suspended ${formatDayTime(suspendedAt)} · Reason: Selling fake tickets`);
    expect(suspended).not.toHaveTextContent("Reason given");

    const rejected = articleOf("Org r1");
    expect(within(rejected).getByText("Rejected", { selector: "p.eyebrow" })).toBeInTheDocument();
    expect(rejected).toHaveTextContent(`Rejected ${formatDayTime("2026-10-01T00:00:00.000Z")} · Reason: Not events`);
    expect(within(rejected).queryByText("Suspended", { selector: "p.eyebrow" })).toBeNull();

    expect(within(articleOf("Org r2")).getByText("Rejected", { selector: "p.eyebrow" })).toBeInTheDocument();
    expect(articleOf("Org r2")).toHaveTextContent("Reason: Still not events");
  });

  it("no status eyebrow for pending or approved organisers", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    expect(within(articleOf("Org a1")).queryByText(/^(Suspended|Rejected)$/)).toBeNull();
  });
});

describe("Admin organisers: already reviewed", () => {
  it.each([
    [409, "approve"],
    [404, "approve"],
    [409, "reject"],
    [404, "reject"],
  ] as const)("%i on %s: takes it off the list and says why", async (status, action) => {
    listing("pending", [organiser("p1", { status: "pending" }), organiser("p2", { status: "pending" })]);
    adminApproveOrganiser.mockRejectedValue(new ApiError(status, "Already reviewed."));
    adminRejectOrganiser.mockRejectedValue(new ApiError(status, "Already reviewed."));
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    const article = articleOf("Org p1");
    if (action === "approve") {
      fireEvent.click(within(article).getByRole("button", { name: "Approve" }));
    } else {
      fireEvent.click(within(article).getByRole("button", { name: "Reject with a reason" }));
      fireEvent.change(within(article).getByLabelText("Reason (shown to the applicant)"), {
        target: { value: "Nope" },
      });
      fireEvent.click(within(article).getByRole("button", { name: "Confirm rejection" }));
    }
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Org p1" })).toBeNull());
    expect(actionStatus()).toHaveTextContent("Org p1 was already reviewed, so it’s been taken off this list.");
    const next = screen.getByRole("heading", { name: "Org p2" });
    await waitFor(() => expect(next).toHaveFocus());
    expect(next).not.toHaveAttribute("aria-describedby");
  });
});

describe("Admin organisers: an expired session while reviewing", () => {
  it("signs in right there, keeping the rejection reason, then the rejection can be confirmed", async () => {
    listing("pending", [organiser("p1", { status: "pending" })]);
    adminRejectOrganiser
      .mockRejectedValueOnce(new SessionExpiredError())
      .mockResolvedValueOnce(organiser("p1", { status: "rejected" }));
    const auth = renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    fireEvent.click(screen.getByRole("button", { name: "Reject with a reason" }));
    const reason = screen.getByLabelText("Reason (shown to the applicant)");
    fireEvent.change(reason, { target: { value: "Not events" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm rejection" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your session has expired. Sign in again below, then confirm the rejection.",
    );
    expect(screen.getByLabelText("Email")).toHaveValue("organiser@example.com");
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm rejection" })).toHaveFocus());
    expect(auth.signIn).toHaveBeenCalled();
    expect(reason).toHaveValue("Not events");
    expect(screen.queryByLabelText("Password")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
    expect(adminRejectOrganiser).toHaveBeenLastCalledWith("p1", "Not events", expect.any(Function));
  });

  it("only one sign-in form is shown when two actions hit an expired session", async () => {
    listing("pending", [organiser("p1", { status: "pending" }), organiser("p2", { status: "pending" })]);
    adminApproveOrganiser.mockRejectedValue(new SessionExpiredError());
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    fireEvent.click(within(articleOf("Org p1")).getByRole("button", { name: "Approve" }));
    await within(articleOf("Org p1")).findByLabelText("Password");
    fireEvent.click(within(articleOf("Org p2")).getByRole("button", { name: "Approve" }));
    await within(articleOf("Org p2")).findByLabelText("Password");
    expect(screen.getAllByLabelText("Password")).toHaveLength(1);
    expect(articleOf("Org p1")).toHaveTextContent("Your session has expired. Sign in again, then approve this application.");
  });
});

describe("Admin organisers: loading", () => {
  it("announces each filter's result and shows the count in the heading", async () => {
    adminListOrganisers.mockImplementation(async ({ status }: AdminListOrganisersQuery) => ({
      items:
        status === "pending"
          ? [organiser("p1", { status }), organiser("p2", { status }), organiser("p3", { status })]
          : [],
    }));
    renderQueue();
    expect(await screen.findByRole("heading", { name: "Pending applications 3" })).toBeInTheDocument();
    // The first page load isn't announced; a chosen filter is.
    expect(loadStatus()).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Approved" }));
    expect(await screen.findByRole("heading", { name: "Approved organisers 0" })).toBeInTheDocument();
    await waitFor(() => expect(loadStatus()).toHaveTextContent("No approved organisers"));

    fireEvent.click(screen.getByRole("button", { name: "Pending" }));
    await waitFor(() => expect(loadStatus()).toHaveTextContent("3 pending applications."));
  });

  it("says when there are more to load", async () => {
    adminListOrganisers.mockImplementation(async ({ status }: AdminListOrganisersQuery) =>
      status === "approved" ? { items: [organiser("a1")], nextCursor: "c1" } : { items: [] },
    );
    await showStatus("approved");
    expect(await screen.findByRole("heading", { name: "Approved organisers 1+" })).toBeInTheDocument();
    await waitFor(() => expect(loadStatus()).toHaveTextContent("1 approved organiser shown, more to load."));
  });

  it("a failed Load more is an alert, and Load more can be tried again", async () => {
    adminListOrganisers
      .mockResolvedValueOnce({ items: [organiser("p1", { status: "pending" })], nextCursor: "c1" })
      .mockRejectedValueOnce(new ApiError(500, "boom"))
      .mockResolvedValueOnce({ items: [organiser("p2", { status: "pending" })] });
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load more organisers.");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Org p2" })).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Admin organisers: logo", () => {
  const LOGO_URL = "/api/organisers/a1/logo?v=1730000000000";

  it("shows the logo (fetched with the admin's token, whatever their status), or no row", async () => {
    listing("pending", [organiser("p1", { status: "pending", logoUrl: "/api/organisers/p1/logo?v=1" }), organiser("p2", { status: "pending" })]);
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });

    const logo = await within(articleOf("Org p1")).findByRole("img", { name: "Org p1’s logo" });
    expect(logo).toHaveAttribute("src", "blob:logo");
    expect(fetchOrganiserLogo).toHaveBeenCalledWith("/api/organisers/p1/logo?v=1", expect.any(Function), expect.any(AbortSignal));
    const term = within(articleOf("Org p1")).getByText("Logo", { selector: "dt" });
    expect(term.nextElementSibling).toContainElement(logo);

    // No logo: no Logo row.
    expect(within(articleOf("Org p2")).queryByText("Logo", { selector: "dt" })).toBeNull();
    expect(within(articleOf("Org p2")).queryByRole("button", { name: "Remove logo…" })).toBeNull();
  });

  it("says when the logo can't be loaded", async () => {
    fetchOrganiserLogo.mockRejectedValue(new ApiError(404, "Not found."));
    listing("approved", [organiser("a1", { logoUrl: LOGO_URL })]);
    await showApproved();
    expect(await within(articleOf("Org a1")).findByText("Couldn’t load the logo.")).toBeInTheDocument();
  });

  it("names logo changes on the log, as when each was uploaded", async () => {
    listing("approved", [
      organiser("a1", {
        recentEdits: [
          {
            kind: "profile_edit",
            at: "2026-09-20T02:30:00.000Z",
            changes: { logo: { old: null, new: "1758335400000" } },
          },
        ],
      }),
    ]);
    await showApproved();
    const log = within(articleOf("Org a1")).getByText(/Recent changes \(1\)/).closest("details") as HTMLElement;
    expect(within(log).getByText("Logo", { selector: "dt" })).toBeInTheDocument();
    expect(log).toHaveTextContent(`After: Uploaded ${formatDayTime("2025-09-20T02:30:00.000Z")}`);
  });

  it("Remove logo… asks for a reason (required, up to 500), removes it, says so and focuses the organiser", async () => {
    const before = organiser("a1", { logoUrl: LOGO_URL });
    const after = organiser("a1", {
      recentEdits: [
        {
          kind: "profile_edit",
          at: "2026-10-21T00:00:00.000Z",
          byStaff: true,
          reason: "Not their logo.",
          changes: { logo: { old: "1730000000000", new: null } },
        },
      ],
    });
    adminRemoveOrganiserLogo.mockResolvedValue(after);
    listing("approved", [before]);
    await showApproved();
    const article = articleOf("Org a1");

    fireEvent.click(within(article).getByRole("button", { name: "Remove logo…" }));
    const group = within(article).getByRole("group", { name: "Remove Org a1’s logo?" });
    const reason = within(group).getByLabelText("Reason (kept on their log)");
    await waitFor(() => expect(reason).toHaveFocus());
    expect(group).toHaveTextContent("0/500");

    fireEvent.click(within(group).getByRole("button", { name: "Remove logo" }));
    expect(reason).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(reason, { target: { value: "x".repeat(501) } });
    fireEvent.click(within(group).getByRole("button", { name: "Remove logo" }));
    expect(reason).toHaveAttribute("aria-invalid", "true");
    expect(adminRemoveOrganiserLogo).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: "Not their logo." } });
    fireEvent.click(within(group).getByRole("button", { name: "Remove logo" }));
    await waitFor(() => expect(adminRemoveOrganiserLogo).toHaveBeenCalledWith("a1", "Not their logo.", expect.any(Function)));
    await waitFor(() => expect(actionStatus()).toHaveTextContent("Removed Org a1’s logo."));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Org a1" })).toHaveFocus());
    const updated = articleOf("Org a1");
    expect(within(updated).queryByRole("button", { name: "Remove logo…" })).toBeNull();
    // The picture is gone, and the row offers to add one.
    expect(within(updated).queryByRole("img", { name: "Org a1’s logo" })).toBeNull();
    expect(updated.querySelector("dl")).toHaveTextContent("No picture yet");
    expect(within(updated).getByText("Edit by the Sheltüh team")).toBeInTheDocument();
  });

  it("Cancel closes it and returns focus to Remove logo…; a failure is shown in place", async () => {
    adminRemoveOrganiserLogo.mockRejectedValue(new ApiError(500, "Boom."));
    listing("approved", [organiser("a1", { logoUrl: LOGO_URL })]);
    await showApproved();
    const article = articleOf("Org a1");

    fireEvent.click(within(article).getByRole("button", { name: "Remove logo…" }));
    fireEvent.click(within(article).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(within(article).getByRole("button", { name: "Remove logo…" })).toHaveFocus());

    fireEvent.click(within(article).getByRole("button", { name: "Remove logo…" }));
    fireEvent.change(within(article).getByLabelText("Reason (kept on their log)"), { target: { value: "Spam." } });
    fireEvent.click(within(article).getByRole("button", { name: "Remove logo" }));
    expect(await within(article).findByRole("alert")).toHaveTextContent("Couldn’t remove the logo. Try again.");
    expect(within(article).getByRole("img", { name: "Org a1’s logo" })).toBeInTheDocument();
  });
});

describe("Admin organisers: adding a picture", () => {
  const png = () => new File(["png"], "logo.png", { type: "image/png" });

  it("an approved host without one: Add picture sends the file, says so and shows it", async () => {
    adminAddOrganiserLogo.mockResolvedValue(organiser("a1", { logoUrl: "/api/organisers/a1/logo?v=2" }));
    listing("approved", [organiser("a1")]);
    await showApproved();
    expect(articleOf("Org a1")).toHaveTextContent("No picture yet");
    const file = png();
    fireEvent.change(within(articleOf("Org a1")).getByLabelText("Picture for Org a1"), { target: { files: [file] } });
    await waitFor(() => expect(adminAddOrganiserLogo).toHaveBeenCalledWith("a1", file, expect.any(Function)));
    await waitFor(() => expect(actionStatus()).toHaveTextContent("Added Org a1’s picture."));
    expect(await within(articleOf("Org a1")).findByRole("img", { name: "Org a1’s logo" })).toBeInTheDocument();
    expect(within(articleOf("Org a1")).queryByRole("button", { name: "Add picture" })).toBeNull();
  });

  it("refuses another kind of file before sending, and shows the API's refusal in place", async () => {
    listing("approved", [organiser("a1")]);
    await showApproved();
    const input = within(articleOf("Org a1")).getByLabelText("Picture for Org a1");
    fireEvent.change(input, { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a JPEG, PNG or WebP image.");
    expect(adminAddOrganiserLogo).not.toHaveBeenCalled();
    adminAddOrganiserLogo.mockRejectedValue(new ApiError(409, "They already have a picture. Remove it first to change it."));
    fireEvent.change(input, { target: { files: [png()] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("They already have a picture."));
    expect(within(articleOf("Org a1")).getByRole("button", { name: "Add picture" })).toBeEnabled();
  });

  it("Email them to add one: sent once, said so; a failure is shown and can be tried again", async () => {
    adminEmailForPicture.mockRejectedValueOnce(new ApiError(503, "The email wasn’t sent.")).mockResolvedValueOnce({ sent: true });
    listing("approved", [organiser("a1"), organiser("a2", { ownerUserId: undefined })]);
    await showApproved();
    const article = articleOf("Org a1");
    fireEvent.click(within(article).getByRole("button", { name: "Email them to add one" }));
    expect(await within(article).findByRole("alert")).toHaveTextContent("The email wasn’t sent.");
    fireEvent.click(within(article).getByRole("button", { name: "Email them to add one" }));
    expect(await within(article).findByText("Email sent to a1@example.com.")).toBeInTheDocument();
    expect(adminEmailForPicture).toHaveBeenCalledWith("a1", expect.any(Function));
    expect(within(article).queryByRole("button", { name: "Email them to add one" })).toBeNull();
    // A host we run ourselves has no account: only the picture can be added.
    expect(within(articleOf("Org a2")).queryByRole("button", { name: "Email them to add one" })).toBeNull();
    expect(within(articleOf("Org a2")).getByRole("button", { name: "Add picture" })).toBeInTheDocument();
  });

  it("isn't offered before approval, or to a host with a picture", async () => {
    listing("pending", [organiser("p1", { status: "pending" })]);
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    expect(screen.queryByRole("button", { name: "Add picture" })).toBeNull();
  });
});

describe("Admin organisers: cover and profile categories", () => {
  const COVER_URL = "/api/organisers/a1/cover?v=1730000000000";
  const COVER_SMALL_URL = "/api/organisers/a1/cover?size=small&v=1730000000000";

  function row(article: HTMLElement, label: string): HTMLElement {
    const dd = within(article).getAllByText(label, { selector: "dt" })[0].nextElementSibling;
    if (!(dd instanceof HTMLElement)) throw new Error(`no ${label} row`);
    return dd;
  }
  /** Something they haven't given (or that was removed) has no row on the card, as the Figma's card has none. */
  function noRow(article: HTMLElement, label: string) {
    // The card's own details (the first list; the edit log below names fields too).
    expect(within(article.querySelector("dl")!).queryByText(label, { selector: "dt" })).toBeNull();
  }

  it("names the reviewed event categories apart from the profile's, and shows own words in quotes", async () => {
    listing("approved", [
      organiser("a1", { profileTags: ["live-music", "poetry-spoken-word"], customTags: ["Late night ", "Queer joy"] }),
      organiser("a2", { profileTags: null, customTags: [] }),
      organiser("a3", { profileTags: [], customTags: [] }),
    ]);
    await showApproved();
    const a1 = articleOf("Org a1");
    expect(row(a1, "Categories")).toHaveTextContent("Live music");
    expect(row(a1, "Profile categories")).toHaveTextContent("Live music · Poetry & spoken word");
    expect(row(a1, "Own words").textContent).toBe("“Late night ”, “Queer joy”");
    noRow(articleOf("Org a2"), "Profile categories");
    noRow(articleOf("Org a2"), "Own words");
    noRow(articleOf("Org a3"), "Profile categories");
    expect(within(articleOf("Org a2")).queryByRole("button", { name: "Remove own words…" })).toBeNull();
  });

  it("shows the small cover (fetched with the admin's token), or None, and says when it can't be loaded", async () => {
    listing("approved", [organiser("a1", { coverUrl: COVER_URL, coverSmallUrl: COVER_SMALL_URL }), organiser("a2")]);
    await showApproved();
    const cover = await within(articleOf("Org a1")).findByRole("img", { name: "Org a1’s cover photo" });
    expect(cover).toHaveAttribute("src", "blob:logo");
    expect(fetchOrganiserCover).toHaveBeenCalledWith(COVER_SMALL_URL, expect.any(Function), expect.any(AbortSignal));
    expect(row(articleOf("Org a1"), "Cover photo")).toContainElement(cover);
    noRow(articleOf("Org a2"), "Cover photo");
    expect(within(articleOf("Org a2")).queryByRole("button", { name: "Remove cover…" })).toBeNull();
  });

  it("says when the cover can't be loaded", async () => {
    fetchOrganiserCover.mockRejectedValue(new ApiError(404, "Not found."));
    listing("approved", [organiser("a1", { coverUrl: COVER_URL, coverSmallUrl: COVER_SMALL_URL })]);
    await showApproved();
    expect(await within(articleOf("Org a1")).findByText("Couldn’t load the cover photo.")).toBeInTheDocument();
  });

  it("Remove cover… removes it with a reason, says so and drops its row", async () => {
    adminRemoveOrganiserCover.mockResolvedValue(organiser("a1"));
    listing("approved", [organiser("a1", { coverUrl: COVER_URL, coverSmallUrl: COVER_SMALL_URL })]);
    await showApproved();
    const article = articleOf("Org a1");
    fireEvent.click(within(article).getByRole("button", { name: "Remove cover…" }));
    const group = within(article).getByRole("group", { name: "Remove Org a1’s cover photo?" });
    fireEvent.change(within(group).getByLabelText("Reason (kept on their log)"), { target: { value: "Not theirs." } });
    fireEvent.click(within(group).getByRole("button", { name: "Remove cover" }));
    await waitFor(() => expect(adminRemoveOrganiserCover).toHaveBeenCalledWith("a1", "Not theirs.", expect.any(Function)));
    await waitFor(() => expect(actionStatus()).toHaveTextContent("Removed Org a1’s cover photo."));
    noRow(articleOf("Org a1"), "Cover photo");
  });

  it("Remove own words… clears them with a reason; a failure is shown in place", async () => {
    adminRemoveOrganiserTags.mockRejectedValueOnce(new ApiError(500, "Boom.")).mockResolvedValueOnce(
      organiser("a1", { profileTags: ["art"], customTags: [] }),
    );
    listing("approved", [organiser("a1", { profileTags: ["art"], customTags: ["Late night"] })]);
    await showApproved();
    const article = articleOf("Org a1");
    fireEvent.click(within(article).getByRole("button", { name: "Remove own words…" }));
    const group = within(article).getByRole("group", { name: "Remove Org a1’s own words?" });
    fireEvent.change(within(group).getByLabelText("Reason (kept on their log)"), { target: { value: "A claim." } });
    fireEvent.click(within(group).getByRole("button", { name: "Remove own words" }));
    expect(await within(article).findByRole("alert")).toHaveTextContent("Couldn’t remove the own words. Try again.");
    fireEvent.click(within(group).getByRole("button", { name: "Remove own words" }));
    await waitFor(() => expect(actionStatus()).toHaveTextContent("Removed Org a1’s own words."));
    expect(adminRemoveOrganiserTags).toHaveBeenLastCalledWith("a1", "A claim.", expect.any(Function));
    noRow(articleOf("Org a1"), "Own words");
    expect(row(articleOf("Org a1"), "Profile categories")).toHaveTextContent("Art");
  });

  it("one change to an organiser at a time: a second removal waits, so an older record can't land last and bring back what it removed", async () => {
    const cover = deferred<AdminOrganiserRecord>();
    const words = deferred<AdminOrganiserRecord>();
    adminRemoveOrganiserCover.mockReturnValue(cover.promise);
    adminRemoveOrganiserTags.mockReturnValue(words.promise);
    listing("approved", [
      organiser("a1", { coverUrl: COVER_URL, coverSmallUrl: COVER_SMALL_URL, customTags: ["Late night"] }),
    ]);
    await showApproved();
    const article = articleOf("Org a1");

    fireEvent.click(within(article).getByRole("button", { name: "Remove cover…" }));
    const coverGroup = within(article).getByRole("group", { name: "Remove Org a1’s cover photo?" });
    fireEvent.change(within(coverGroup).getByLabelText("Reason (kept on their log)"), { target: { value: "Not theirs." } });
    fireEvent.click(within(coverGroup).getByRole("button", { name: "Remove cover" }));
    await waitFor(() => expect(adminRemoveOrganiserCover).toHaveBeenCalledTimes(1));
    expect(within(coverGroup).getByRole("button", { name: "Removing…" })).toHaveAttribute("aria-disabled", "true");

    // While the cover's removal is in flight, Remove own words can be filled in but waits.
    fireEvent.click(within(article).getByRole("button", { name: "Remove own words…" }));
    const wordsGroup = within(article).getByRole("group", { name: "Remove Org a1’s own words?" });
    fireEvent.change(within(wordsGroup).getByLabelText("Reason (kept on their log)"), { target: { value: "A claim." } });
    const removeWords = within(wordsGroup).getByRole("button", { name: "Remove own words" });
    expect(removeWords).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(removeWords);
    expect(adminRemoveOrganiserTags).not.toHaveBeenCalled();

    // The cover's record still has the own words (they weren't removed when it was read).
    await act(async () => cover.resolve(organiser("a1", { customTags: ["Late night"] })));
    noRow(articleOf("Org a1"), "Cover photo");
    const ready = within(articleOf("Org a1")).getByRole("button", { name: "Remove own words" });
    expect(ready).not.toHaveAttribute("aria-disabled");
    fireEvent.click(ready);
    await waitFor(() => expect(adminRemoveOrganiserTags).toHaveBeenCalledWith("a1", "A claim.", expect.any(Function)));
    await act(async () => words.resolve(organiser("a1", { customTags: [] })));

    // The newest record stays: neither the cover nor the own words come back.
    await waitFor(() => expect(actionStatus()).toHaveTextContent("Removed Org a1’s own words."));
    noRow(articleOf("Org a1"), "Cover photo");
    noRow(articleOf("Org a1"), "Own words");
    expect(within(articleOf("Org a1")).queryByRole("button", { name: /^Remove (cover|own words)/ })).toBeNull();
  });

  it("after a removal, closes the form and frees its buttons even if the record still has something to remove", async () => {
    // They saved new own words between the removal and the record being read back.
    adminRemoveOrganiserTags.mockResolvedValue(organiser("a1", { customTags: ["Queer joy"] }));
    listing("approved", [organiser("a1", { customTags: ["Late night"] })]);
    await showApproved();
    const article = articleOf("Org a1");
    fireEvent.click(within(article).getByRole("button", { name: "Remove own words…" }));
    const group = within(article).getByRole("group", { name: "Remove Org a1’s own words?" });
    fireEvent.change(within(group).getByLabelText("Reason (kept on their log)"), { target: { value: "A claim." } });
    fireEvent.click(within(group).getByRole("button", { name: "Remove own words" }));

    await waitFor(() => expect(actionStatus()).toHaveTextContent("Removed Org a1’s own words."));
    expect(row(articleOf("Org a1"), "Own words").textContent).toBe("“Queer joy”");
    expect(within(articleOf("Org a1")).queryByRole("group", { name: "Remove Org a1’s own words?" })).toBeNull();
    const reopen = within(articleOf("Org a1")).getByRole("button", { name: "Remove own words…" });
    expect(reopen).not.toHaveAttribute("aria-disabled");

    // Opened again: a fresh reason, and Remove and Cancel both work.
    fireEvent.click(reopen);
    const again = within(articleOf("Org a1")).getByRole("group", { name: "Remove Org a1’s own words?" });
    expect(within(again).getByLabelText("Reason (kept on their log)")).toHaveValue("");
    expect(within(again).getByRole("button", { name: "Remove own words" })).not.toHaveAttribute("aria-disabled");
    expect(within(again).getByRole("button", { name: "Cancel" })).not.toHaveAttribute("aria-disabled");
  });

  it("logs chips as labels, and tells 'not chosen' from 'chose none'", async () => {
    listing("approved", [
      organiser("a1", {
        recentEdits: [
          {
            kind: "profile_edit",
            at: "2026-10-21T00:00:00.000Z",
            changes: {
              profileTags: { old: null, new: "live-music, pop-ups-markets" },
              customTags: { old: null, new: "Late night" },
            },
          },
          {
            kind: "profile_edit",
            at: "2026-10-22T00:00:00.000Z",
            changes: { profileTags: { old: "art", new: "" } },
          },
        ],
      }),
    ]);
    await showApproved();
    const log = within(articleOf("Org a1")).getByText(/Recent changes \(2\)/).closest("details") as HTMLElement;
    expect(log).toHaveTextContent("Before: Not chosen yet (their profile showed their event categories)");
    expect(log).toHaveTextContent("After: Live music, Pop-ups & markets");
    // Own words quoted, as the row above shows them.
    expect(log).toHaveTextContent("After: “Late night”");
    expect(log).toHaveTextContent("Before: ArtAfter: None chosen");
  });
});

describe("Admin organisers: the URL and search", () => {
  it("opens on the URL's status and search (the hub's Find an organiser link), with the search in the box", async () => {
    fakeUrl.set("status=approved&q=neon");
    listing("approved", [organiser("a1", { displayName: "Neon Nights" })]);
    renderQueue();
    expect(await screen.findByRole("heading", { name: "Neon Nights" })).toBeInTheDocument();
    expect(adminListOrganisers).toHaveBeenCalledWith({ status: "approved", q: "neon" }, expect.any(Function));
    expect(screen.getByRole("button", { name: "Approved" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("searchbox", { name: "Search by name, email or handle" })).toHaveValue("neon");
    expect(screen.getByText("Matching “neon”.")).toBeInTheDocument();
  });

  it("searches on submit and clears, keeping focus in the search box; the same search again reloads", async () => {
    listing("pending", [organiser("p1", { status: "pending" })]);
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    const box = screen.getByRole("searchbox", { name: "Search by name, email or handle" });
    fireEvent.change(box, { target: { value: "  @static  " } });
    const searchButton = screen.getByRole("button", { name: "Search" });
    searchButton.focus();
    fireEvent.click(searchButton);
    expect(fakeUrl.replace).toHaveBeenLastCalledWith("/admin/organisers?q=%40static", { scroll: false });
    await waitFor(() =>
      expect(adminListOrganisers).toHaveBeenLastCalledWith({ status: "pending", q: "@static" }, expect.any(Function)),
    );
    // Not remounted: the same box, still focused, showing the search.
    expect(screen.getByRole("searchbox", { name: "Search by name, email or handle" })).toBe(box);
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveValue("@static");
    await waitFor(() => expect(loadStatus()).toHaveTextContent("1 pending application matching “@static”."));

    const calls = adminListOrganisers.mock.calls.length;
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    await waitFor(() => expect(adminListOrganisers).toHaveBeenCalledTimes(calls + 1));
    expect(adminListOrganisers).toHaveBeenLastCalledWith({ status: "pending", q: "@static" }, expect.any(Function));

    const clear = await screen.findByRole("button", { name: "Clear search" });
    clear.focus();
    fireEvent.click(clear);
    expect(fakeUrl.replace).toHaveBeenLastCalledWith("/admin/organisers", { scroll: false });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  });

  it("a search with no match says so, with Clear search", async () => {
    fakeUrl.set("q=zzz");
    listing("approved", []);
    renderQueue();
    expect(await screen.findByText("Nothing matches “zzz”")).toBeInTheDocument();
  });

  it.each(["succeeds", "fails"] as const)(
    "a Load more that %s after the filter changed leaves the new list alone",
    async (outcome) => {
      let finishMore: (page: { items: AdminOrganiserRecord[] }) => void = () => {};
      let failMore: (err: unknown) => void = () => {};
      adminListOrganisers.mockImplementation(async ({ status, cursor }: AdminListOrganisersQuery) => {
        if (cursor === "c1") {
          return new Promise((resolve, reject) => {
            finishMore = resolve;
            failMore = reject;
          });
        }
        return status === "pending"
          ? { items: [organiser("p1", { status })], nextCursor: "c1" }
          : { items: [organiser("a1")], nextCursor: "c9" };
      });
      renderQueue();
      await screen.findByRole("heading", { name: "Org p1" });
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      expect(screen.getByRole("button", { name: "Loading…" })).toBeInTheDocument();
      const approved = screen.getByRole("button", { name: "Approved" });
      approved.focus();
      fireEvent.click(approved);
      await screen.findByRole("heading", { name: "Org a1" });
      // The new list's own Load more isn't busy.
      expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
      if (outcome === "succeeds") finishMore({ items: [organiser("p2", { status: "pending" })] });
      else failMore(new ApiError(500, "boom"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Nothing from the pending list's second page: no organiser, no error, no focus move, no busy button.
      expect(screen.queryByRole("heading", { name: "Org p2" })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(approved).toHaveFocus();
      expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Approved organisers 1+");
    },
  );
});

describe("Admin organisers: reviewing an organiser's events before they go live", () => {
  it("says how an approved organiser's events go live; pending ones have no switch", async () => {
    listing("approved", [organiser("a1"), organiser("a2", { eventReviewRequired: true })]);
    await showApproved();
    expect(articleOf("Org a1")).toHaveTextContent("Their events: go live when they publish them");
    expect(articleOf("Org a2")).toHaveTextContent("Their events: come to you for review before they go live");
    expect(within(articleOf("Org a2")).getByRole("button", { name: "Stop reviewing their events first…" })).toBeInTheDocument();
    cleanup();

    fakeUrl.set("");
    listing("pending", [organiser("p1", { status: "pending" })]);
    renderQueue();
    await screen.findByRole("heading", { name: "Org p1" });
    expect(within(articleOf("Org p1")).queryByRole("button", { name: /Review this organiser/ })).toBeNull();
  });

  it("turning it on asks for a reason (focused, required, up to 500), then says so and focuses the organiser", async () => {
    listing("approved", [organiser("a1")]);
    adminSetEventReviewRequired.mockResolvedValue(organiser("a1", { eventReviewRequired: true }));
    await showApproved();
    const article = articleOf("Org a1");
    fireEvent.click(within(article).getByRole("button", { name: "Review this organiser’s events before they go live…" }));
    const group = within(article).getByRole("group", { name: /^Review Org a1’s events before they go live\?/ });
    expect(group).toHaveTextContent("what’s already live stays live");
    const reason = within(group).getByLabelText("Reason (kept on their log)");
    await waitFor(() => expect(reason).toHaveFocus());

    fireEvent.click(within(group).getByRole("button", { name: "Review their events" }));
    expect(reason).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(reason, { target: { value: "x".repeat(501) } });
    fireEvent.click(within(group).getByRole("button", { name: "Review their events" }));
    expect(reason).toHaveAttribute("aria-invalid", "true");
    expect(adminSetEventReviewRequired).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: "Two reported events this week." } });
    fireEvent.click(within(group).getByRole("button", { name: "Review their events" }));
    await waitFor(() =>
      expect(adminSetEventReviewRequired).toHaveBeenCalledWith("a1", true, "Two reported events this week.", expect.any(Function)),
    );
    await waitFor(() =>
      expect(actionStatus()).toHaveTextContent("Org a1’s events now come to you for review before they go live."),
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "Org a1" })).toHaveFocus());
    expect(articleOf("Org a1")).toHaveTextContent("Their events: come to you for review before they go live");
  });

  it("turning it off sends false; Cancel returns to the button; a failure is shown in place", async () => {
    listing("approved", [organiser("a1", { eventReviewRequired: true })]);
    adminSetEventReviewRequired
      .mockRejectedValueOnce(new ApiError(500, "Boom."))
      .mockResolvedValueOnce(organiser("a1", { eventReviewRequired: false }));
    await showApproved();
    const article = articleOf("Org a1");
    const open = () => within(article).getByRole("button", { name: "Stop reviewing their events first…" });
    fireEvent.click(open());
    fireEvent.click(within(article).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(open()).toHaveFocus());

    fireEvent.click(open());
    fireEvent.change(within(article).getByLabelText("Reason (kept on their log)"), { target: { value: "Settled." } });
    fireEvent.click(within(article).getByRole("button", { name: "Stop reviewing first" }));
    expect(await within(article).findByRole("alert")).toHaveTextContent("Couldn’t change this setting. Try again.");
    fireEvent.click(within(article).getByRole("button", { name: "Stop reviewing first" }));
    await waitFor(() => expect(adminSetEventReviewRequired).toHaveBeenLastCalledWith("a1", false, "Settled.", expect.any(Function)));
    await waitFor(() => expect(actionStatus()).toHaveTextContent("Org a1’s events now go live when they publish them."));
  });

  it("shows the API's reason error on the field", async () => {
    listing("approved", [organiser("a1")]);
    adminSetEventReviewRequired.mockRejectedValue(new ApiError(400, "Invalid", { reason: "Reasons can't contain links." }));
    await showApproved();
    const article = articleOf("Org a1");
    fireEvent.click(within(article).getByRole("button", { name: "Review this organiser’s events before they go live…" }));
    const reason = within(article).getByLabelText("Reason (kept on their log)");
    fireEvent.change(reason, { target: { value: "See https://x.example" } });
    fireEvent.click(within(article).getByRole("button", { name: "Review their events" }));
    expect(await within(article).findByText("Reasons can't contain links.")).toBeInTheDocument();
    expect(reason).toHaveFocus();
  });
});
