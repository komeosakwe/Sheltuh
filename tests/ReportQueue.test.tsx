// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReportQueue from "@/components/admin/ReportQueue";
import { ApiError } from "@/lib/api/client";
import type { AdminReport } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { fakeUrl } from "./test-utils/fakeUrl";

vi.mock("next/navigation", async () => (await import("./test-utils/fakeUrl")).fakeNavigation);

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const adminListReports = vi.fn();
const adminResolveReport = vi.fn();
const adminGetReport = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminListReports: (...args: unknown[]) => adminListReports(...args),
  adminGetReport: (...args: unknown[]) => adminGetReport(...args),
  adminResolveReport: (...args: unknown[]) => adminResolveReport(...args),
}));

beforeEach(() => {
  fakeUrl.set("");
  fakeUrl.replace.mockReset();
  adminListReports.mockReset();
  adminResolveReport.mockReset();
  adminGetReport.mockReset();
});
afterEach(cleanup);

function report(id: string, overrides: Partial<AdminReport> = {}): AdminReport {
  return {
    reportId: id,
    status: "open",
    reason: "harassment",
    createdAt: "2026-09-26T09:00:00.000Z",
    reportedDisplayName: `Person ${id}`,
    reportedAccountExists: true,
    reportedSuspended: false,
    eventTitle: "Neon Static",
    context: [],
    ...overrides,
  };
}

function renderQueue() {
  return render(
    <FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}>
      <ReportQueue />
    </FakeAuthProvider>,
  );
}

describe("Admin: member reports", () => {
  it("an event chat message: its kind, the chat it was in, and the messages around it by name", async () => {
    adminListReports.mockResolvedValue({
      items: [
        report("c1", {
          targetType: "event_message",
          eventId: "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6",
          messageBody: "Nasty words",
          context: [
            { from: "other", name: "Neon Nights", body: "Doors at 8", sentAt: "2026-09-26T08:00:00.000Z" },
            { from: "reporter", name: "Blair", body: "Can't wait", sentAt: "2026-09-26T08:05:00.000Z" },
          ],
        }),
      ],
    });
    renderQueue();
    const heading = await screen.findByRole("heading", { name: "Harassment or bullying: Person c1" });
    const article = heading.closest("article");
    if (!article) throw new Error("no article");
    expect(article).toHaveTextContent("Event chat message");
    expect(article).toHaveTextContent("In the chat for Neon Static");
    expect(article).not.toHaveTextContent("Met at");
    expect(article).toHaveTextContent("Chat around the message (2)");
    expect(article).toHaveTextContent("Neon Nights");
    expect(article).toHaveTextContent("Blair (reporter)");
  });

  it("shows open reports with the evidence as plain text", async () => {
    adminListReports.mockResolvedValue({
      items: [
        report("r1", {
          details: "Kept messaging <img src=x onerror=alert(1)>",
          messageBody: "line one\nline two",
          context: [
            { from: "reporter", body: "Hi", sentAt: "2026-09-26T08:00:00.000Z" },
            { from: "reported", body: "<script>x</script>", sentAt: "2026-09-26T08:05:00.000Z" },
          ],
        }),
      ],
    });
    const { container } = renderQueue();
    const heading = await screen.findByRole("heading", { name: "Harassment or bullying: Person r1" });
    const article = heading.closest("article");
    if (!article) throw new Error("no article");
    expect(adminListReports).toHaveBeenCalledWith("open", expect.any(Function));
    expect(article).toHaveTextContent("Kept messaging <img src=x onerror=alert(1)>");
    expect(article).toHaveTextContent("Met at Neon Static");
    expect(within(article).getByText(/line one/).textContent).toBe("line one\nline two");
    expect(article).toHaveTextContent("<script>x</script>");
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getByRole("button", { name: "Open" })).toHaveAttribute("aria-pressed", "true");
    // Pressed is filled (the Figma chip), as well as announced.
    expect(screen.getByRole("button", { name: "Open" })).toHaveClass("bg-foreground", "text-background");
  });

  it("Dismiss sends the note, removes the report, announces it and focuses the next", async () => {
    adminListReports.mockResolvedValue({ items: [report("r1"), report("r2")] });
    adminResolveReport.mockResolvedValue(report("r1", { status: "dismissed" }));
    renderQueue();
    await screen.findByRole("heading", { name: /Person r1/ });
    const first = screen.getByRole("heading", { name: /Person r1/ }).closest("article") as HTMLElement;
    fireEvent.change(within(first).getByLabelText("Note (admins only, optional)"), { target: { value: " Not a breach " } });
    fireEvent.click(within(first).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Person r1/ })).toBeNull());
    expect(adminResolveReport).toHaveBeenCalledWith("r1", { action: "dismiss", note: "Not a breach", additionsSeen: 0 }, expect.any(Function));
    expect(screen.getByRole("status")).toHaveTextContent("Report dismissed.");
    await waitFor(() => expect(screen.getByRole("heading", { name: /Person r2/ })).toHaveFocus());
  });

  it("Suspend asks first (focus on Cancel), then suspends", async () => {
    adminListReports.mockResolvedValue({ items: [report("r1")] });
    adminResolveReport.mockResolvedValue(report("r1", { status: "actioned" }));
    renderQueue();
    await screen.findByRole("heading", { name: /Person r1/ });
    fireEvent.click(screen.getByRole("button", { name: "Suspend member" }));
    expect(screen.getByRole("group", { name: /Suspend Person r1\?/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Suspend member" })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "Suspend member" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, suspend" }));
    await waitFor(() =>
      expect(adminResolveReport).toHaveBeenCalledWith("r1", { action: "suspend", note: undefined, additionsSeen: 0 }, expect.any(Function)),
    );
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Member suspended. Report closed.");
  });

  it("an event report names the event and its reason, links to it, and is dismissed or dealt with: there's no member to suspend", async () => {
    adminListReports.mockResolvedValue({
      items: [
        report("r1", {
          targetType: "event",
          reason: "not_as_described",
          reportedDisplayName: undefined,
          reportedAccountExists: false,
          eventTitle: "Neon Static",
          eventId: "e-1",
        }),
      ],
    });
    adminResolveReport.mockResolvedValue(report("r1", { status: "actioned" }));
    renderQueue();
    const heading = await screen.findByRole("heading", { name: "It wasn’t as described: Neon Static" });
    const article = heading.closest("article") as HTMLElement;
    expect(within(article).getByRole("link", { name: "Open the event" })).toHaveAttribute("href", "/admin/events/e-1/edit");
    expect(article).not.toHaveTextContent(/Account deleted|Suspending isn’t available|Met at/);
    expect(within(article).queryByRole("button", { name: "Suspend member" })).toBeNull();
    fireEvent.click(within(article).getByRole("button", { name: "Dealt with" }));
    await waitFor(() =>
      expect(adminResolveReport).toHaveBeenCalledWith("r1", { action: "action", note: undefined, additionsSeen: 0 }, expect.any(Function)),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Report closed as dealt with.");
  });

  it("shows what the same person reported again, beside what they first said", async () => {
    adminListReports.mockResolvedValue({
      items: [
        report("r1", {
          details: "Shouted at people",
          additions: [{ reason: "spam", details: "And <b>links</b>", createdAt: "2026-09-27T09:00:00.000Z" }],
        }),
      ],
    });
    renderQueue();
    const article = (await screen.findByRole("heading", { name: /Person r1/ })).closest("article") as HTMLElement;
    expect(article).toHaveTextContent("Shouted at people");
    expect(within(article).getByText(/^Reported again/)).toBeInTheDocument();
    expect(within(article).getByText("And <b>links</b>")).toBeInTheDocument();
  });

  it("409 (someone else resolved it): the report leaves the queue and that's announced", async () => {
    adminListReports.mockResolvedValue({ items: [report("r1")] });
    adminResolveReport.mockRejectedValue(new ApiError(409, "This report has already been resolved."));
    renderQueue();
    await screen.findByRole("heading", { name: /Person r1/ });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("already resolved by someone else");
  });

  describe("something was added since the report was loaded (409 report_changed)", () => {
    const first = { reason: "spam" as const, details: "First extra", createdAt: "2026-09-27T09:00:00.000Z" };
    const later = { reason: "harassment" as const, details: "He came back", createdAt: "2026-09-28T09:00:00.000Z" };
    const refused = () => new ApiError(409, "Something was added", undefined, { code: "report_changed" });

    it("keeps the report, shows what was added, says so, and asks again before suspending", async () => {
      adminListReports.mockResolvedValue({ items: [report("r1", { additions: [first] }), report("r2")] });
      adminResolveReport.mockRejectedValueOnce(refused());
      adminGetReport.mockResolvedValue(report("r1", { additions: [first, later] }));
      renderQueue();
      const heading = await screen.findByRole("heading", { name: /Person r1/ });
      const article = heading.closest("article") as HTMLElement;
      const note = within(article).getByLabelText("Note (admins only, optional)");
      fireEvent.change(note, { target: { value: "Seen it" } });
      fireEvent.click(within(article).getByRole("button", { name: "Suspend member" }));
      fireEvent.click(within(article).getByRole("button", { name: "Yes, suspend" }));

      expect(await within(article).findByText("He came back")).toBeInTheDocument();
      expect(adminResolveReport).toHaveBeenLastCalledWith(
        "r1",
        { action: "suspend", note: "Seen it", additionsSeen: 1 },
        expect.any(Function),
      );
      expect(adminGetReport).toHaveBeenCalledWith("r1", expect.any(Function));
      expect(screen.getByRole("status")).toHaveTextContent("Something was added to this report. It’s still open.");
      expect(within(article).getByText("Something was added to this report.")).toBeVisible();
      await waitFor(() => expect(heading).toHaveFocus());
      // Decided afresh, with the note kept, and now with what's on screen.
      expect(within(article).queryByRole("button", { name: "Yes, suspend" })).toBeNull();
      expect(note).toHaveValue("Seen it");
      expect(screen.getByRole("heading", { name: /Person r2/ })).toBeInTheDocument();
      adminResolveReport.mockResolvedValueOnce(report("r1", { status: "dismissed" }));
      fireEvent.click(within(article).getByRole("button", { name: "Dismiss" }));
      await waitFor(() => expect(screen.queryByRole("heading", { name: /Person r1/ })).toBeNull());
      expect(adminResolveReport).toHaveBeenLastCalledWith(
        "r1",
        { action: "dismiss", note: "Seen it", additionsSeen: 2 },
        expect.any(Function),
      );
    });

    it("if it can't be loaded again, it stays, says why, and the next press still sends the old count", async () => {
      adminListReports.mockResolvedValue({ items: [report("r1")] });
      adminResolveReport.mockRejectedValue(refused());
      adminGetReport.mockRejectedValue(new ApiError(500, "boom"));
      renderQueue();
      await screen.findByRole("heading", { name: /Person r1/ });
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("It couldn’t be loaded, so the report is still open.");
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      await waitFor(() => expect(adminResolveReport).toHaveBeenCalledTimes(2));
      expect(adminResolveReport.mock.calls[1][1]).toMatchObject({ additionsSeen: 0 });
    });

    it("if someone else closed it meanwhile, it leaves the queue", async () => {
      adminListReports.mockResolvedValue({ items: [report("r1")] });
      adminResolveReport.mockRejectedValue(refused());
      adminGetReport.mockResolvedValue(report("r1", { status: "dismissed" }));
      renderQueue();
      await screen.findByRole("heading", { name: /Person r1/ });
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("already resolved by someone else");
    });
  });

  it("other failures are shown on the report and it stays", async () => {
    adminListReports.mockResolvedValue({ items: [report("r1")] });
    adminResolveReport.mockRejectedValue(new ApiError(500, "boom"));
    renderQueue();
    await screen.findByRole("heading", { name: /Person r1/ });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save that. Try again.");
    expect(screen.getByRole("heading", { name: /Person r1/ })).toBeInTheDocument();
  });

  it("switches to resolved reports, which have no actions and show the outcome", async () => {
    adminListReports.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({
      items: [report("r9", { status: "dismissed", resolvedAt: "2026-09-27T09:00:00.000Z", resolutionNote: "Fine" })],
    });
    renderQueue();
    await screen.findByText("Nothing to review");
    fireEvent.click(screen.getByRole("button", { name: "Dismissed" }));
    const heading = await screen.findByRole("heading", { name: /Person r9/ });
    expect(adminListReports).toHaveBeenLastCalledWith("dismissed", expect.any(Function));
    expect(fakeUrl.replace).toHaveBeenLastCalledWith("/admin/reports?status=dismissed", { scroll: false });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Dismissed reports");
    const article = heading.closest("article") as HTMLElement;
    expect(article).toHaveTextContent("Note: Fine");
    expect(within(article).queryByRole("button")).toBeNull();
  });

  it("doesn't offer Suspend when there's nothing to suspend, and says why", async () => {
    adminListReports.mockResolvedValue({
      items: [
        report("r1", { reportedSuspended: true }),
        report("r2", { reportedAccountExists: false, reportedDisplayName: "Gone G." }),
      ],
    });
    renderQueue();
    const first = (await screen.findByRole("heading", { name: /Person r1/ })).closest("article") as HTMLElement;
    const second = screen.getByRole("heading", { name: /Gone G\./ }).closest("article") as HTMLElement;
    for (const article of [first, second]) {
      expect(within(article).queryByRole("button", { name: "Suspend member" })).toBeNull();
      expect(within(article).getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
    }
    expect(first).toHaveTextContent("They’re already suspended");
    expect(second).toHaveTextContent("Suspending isn’t available: they’ve deleted their account.");
  });

  it("dates from another year carry the year; the transcript has a visible disclosure marker", async () => {
    adminListReports.mockResolvedValue({
      items: [report("r1", { createdAt: "2024-06-01T02:00:00.000Z", context: [{ from: "reported", body: "hi", sentAt: "2024-06-01T01:00:00.000Z" }] })],
    });
    renderQueue();
    const article = (await screen.findByRole("heading", { name: /Person r1/ })).closest("article") as HTMLElement;
    expect(article).toHaveTextContent(/Reported .* 2024, /);
    const summary = article.querySelector("summary");
    expect(summary?.querySelector("[aria-hidden='true']")).toHaveTextContent("▸");
  });

  it("keeps its filter in ?status=, with plain labels: a suspended member's reports are under Action taken", async () => {
    fakeUrl.set("status=actioned");
    adminListReports.mockResolvedValue({ items: [] });
    renderQueue();
    expect(await screen.findByText("None yet")).toBeInTheDocument();
    expect(adminListReports).toHaveBeenCalledWith("actioned", expect.any(Function));
    const group = screen.getByRole("group", { name: "Show reports" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open", "Action taken", "Dismissed"]);
    expect(within(group).getByRole("button", { name: "Action taken" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Reports: action taken");
    fireEvent.click(within(group).getByRole("button", { name: "Open" }));
    expect(fakeUrl.replace).toHaveBeenLastCalledWith("/admin/reports", { scroll: false });
    await waitFor(() => expect(adminListReports).toHaveBeenLastCalledWith("open", expect.any(Function)));
  });
});
