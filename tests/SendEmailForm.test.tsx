// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminOwnerProvider } from "@/components/admin/AdminSessionExpired";
import SendEmailForm from "@/components/admin/SendEmailForm";
import { ApiError } from "@/lib/api/client";
import type { AdminEmailTemplate } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("next/navigation", async () => (await import("./test-utils/fakeUrl")).fakeNavigation);

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const adminListEmailTemplates = vi.fn();
const adminPreviewEmailTemplate = vi.fn();
const adminSendEmailTemplate = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminListEmailTemplates: (...args: unknown[]) => adminListEmailTemplates(...args),
  adminPreviewEmailTemplate: (...args: unknown[]) => adminPreviewEmailTemplate(...args),
  adminSendEmailTemplate: (...args: unknown[]) => adminSendEmailTemplate(...args),
}));

const TEMPLATES: AdminEmailTemplate[] = [
  {
    id: "organiser-meeting",
    label: "After a meeting",
    description: "Thanks an organiser for meeting.",
    fields: [
      { name: "firstName", label: "Their first name", required: true, maxLength: 80 },
      { name: "eventName", label: "Event or organisation", required: true, maxLength: 80 },
      { name: "teamMemberName", label: "Your name", required: true, maxLength: 80 },
    ],
  },
  {
    id: "organiser-next-steps",
    label: "Before your first event",
    description: "Listings, pricing, refunds.",
    fields: [{ name: "firstName", label: "Their first name", required: false, maxLength: 80 }],
  },
];

const SUBJECT = "Great to meet you, Sam: next steps for Static Collective";

beforeEach(() => {
  for (const fn of [adminListEmailTemplates, adminPreviewEmailTemplate, adminSendEmailTemplate]) fn.mockReset();
  adminListEmailTemplates.mockResolvedValue({ items: TEMPLATES });
  adminPreviewEmailTemplate.mockImplementation(async (input: { fields: Record<string, string> }) => ({
    subject: `Great to meet you, ${input.fields.firstName}: next steps for ${input.fields.eventName}`,
    html: `<p>Hi ${input.fields.firstName}</p>`,
    text: `Hi ${input.fields.firstName}`,
  }));
});
afterEach(cleanup);

async function renderForm() {
  render(
    <FakeAuthProvider value={fakeAuthValue({ isAdmin: true, email: "admin@example.com" })}>
      <AdminOwnerProvider>
        <SendEmailForm />
      </AdminOwnerProvider>
    </FakeAuthProvider>,
  );
  return screen.findByRole("form", { name: "Send an email" });
}

function fill(form: HTMLElement) {
  fireEvent.change(within(form).getByLabelText("To"), { target: { value: "sam@example.com" } });
  fireEvent.change(within(form).getByLabelText("Their first name"), { target: { value: "Sam" } });
  fireEvent.change(within(form).getByLabelText("Event or organisation"), { target: { value: "Static Collective" } });
  fireEvent.change(within(form).getByLabelText("Your name"), { target: { value: "Alex" } });
}

describe("SendEmailForm", () => {
  it("previews as it's filled in, confirms, then sends once", async () => {
    const form = await renderForm();
    expect(within(form).getByLabelText(/After a meeting/)).toBeChecked();
    expect(screen.getByText("Fill in the required fields to see a preview.")).toBeInTheDocument();
    fill(form);

    // The live preview (debounced): subject above a sandboxed iframe.
    expect(await screen.findByTestId("send-email-subject")).toHaveTextContent(SUBJECT);
    const frame = screen.getByTitle(`Preview of the email: ${SUBJECT}`);
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame.getAttribute("srcdoc")).toContain("Hi Sam");
    expect(adminPreviewEmailTemplate).toHaveBeenLastCalledWith(
      { templateId: "organiser-meeting", to: "", fields: { firstName: "Sam", eventName: "Static Collective", teamMemberName: "Alex" } },
      expect.any(Function),
      expect.any(AbortSignal),
    );

    fireEvent.click(within(form).getByRole("button", { name: "Review and send" }));
    const question = await screen.findByText(`Send ‘${SUBJECT}’ to sam@example.com?`);
    expect(question).toBeInTheDocument();
    expect(adminSendEmailTemplate).not.toHaveBeenCalled();
    // Locked while confirming.
    expect(within(form).getByLabelText("To")).toBeDisabled();

    adminSendEmailTemplate.mockResolvedValue({ sent: true, to: "sam@example.com", subject: SUBJECT });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sent to sam@example.com.")).toBeInTheDocument();
    expect(adminSendEmailTemplate).toHaveBeenCalledTimes(1);
    expect(adminSendEmailTemplate).toHaveBeenCalledWith(
      {
        templateId: "organiser-meeting",
        to: "sam@example.com",
        fields: { firstName: "Sam", eventName: "Static Collective", teamMemberName: "Alex" },
      },
      expect.any(Function),
    );

    // Another: the sender's name is kept, the recipient's details aren't.
    fireEvent.click(screen.getByRole("button", { name: "Send another email" }));
    const again = await screen.findByRole("form", { name: "Send an email" });
    expect(within(again).getByLabelText("To")).toHaveValue("");
    expect(within(again).getByLabelText("Their first name")).toHaveValue("");
    expect(within(again).getByLabelText("Your name")).toHaveValue("Alex");
  });

  it("locks the form while the review is checked, and sends exactly what was reviewed", async () => {
    const form = await renderForm();
    fill(form);
    await screen.findByTestId("send-email-subject");
    // A slow review: nothing can change under the question while it's checked.
    let finish: (value: { subject: string; html: string; text: string }) => void = () => {};
    adminPreviewEmailTemplate.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    fireEvent.click(within(form).getByRole("button", { name: "Review and send" }));
    await waitFor(() => expect(within(form).getByLabelText("To")).toBeDisabled());
    expect(within(form).getByLabelText("Their first name")).toBeDisabled();
    finish({ subject: SUBJECT, html: "<p>Hi Sam</p>", text: "Hi Sam" });
    await screen.findByText(`Send ‘${SUBJECT}’ to sam@example.com?`);

    adminSendEmailTemplate.mockResolvedValue({ sent: true, to: "sam@example.com", subject: SUBJECT });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    await screen.findByText("Sent to sam@example.com.");
    expect(adminSendEmailTemplate).toHaveBeenCalledWith(
      { templateId: "organiser-meeting", to: "sam@example.com", fields: { firstName: "Sam", eventName: "Static Collective", teamMemberName: "Alex" } },
      expect.any(Function),
    );
  });

  it("Cancel goes back to editing without sending", async () => {
    const form = await renderForm();
    fill(form);
    fireEvent.click(within(form).getByRole("button", { name: "Review and send" }));
    await screen.findByText(`Send ‘${SUBJECT}’ to sam@example.com?`);
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(within(form).getByRole("button", { name: "Review and send" })).toBeInTheDocument();
    expect(within(form).getByLabelText("To")).not.toBeDisabled();
    expect(adminSendEmailTemplate).not.toHaveBeenCalled();
  });

  it("checks the form before asking, and focuses the first problem", async () => {
    const form = await renderForm();
    fireEvent.click(within(form).getByRole("button", { name: "Review and send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Fix these to send the email:");
    expect(alert).toHaveTextContent("To: Enter their email address.");
    expect(alert).toHaveTextContent("Their first name: This field is required.");
    await waitFor(() => expect(within(form).getByLabelText("To")).toHaveFocus());
    expect(within(form).getByLabelText("To")).toHaveAttribute("aria-invalid", "true");
    expect(adminPreviewEmailTemplate).not.toHaveBeenCalled();
  });

  it("says when the send fails, and nothing is marked sent", async () => {
    const form = await renderForm();
    fill(form);
    fireEvent.click(within(form).getByRole("button", { name: "Review and send" }));
    await screen.findByText(`Send ‘${SUBJECT}’ to sam@example.com?`);
    adminSendEmailTemplate.mockRejectedValue(new ApiError(503, "The email wasn’t sent. Email sending may not be set up here."));
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The email wasn’t sent");
    expect(alert).toHaveTextContent("Email sending may not be set up here.");
    expect(screen.queryByText(/Sent to/)).not.toBeInTheDocument();
    // Still on the question: Send again or Cancel.
    expect(within(form).getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("shows the server's field errors on the fields", async () => {
    const form = await renderForm();
    fill(form);
    fireEvent.click(within(form).getByRole("button", { name: "Review and send" }));
    await screen.findByText(`Send ‘${SUBJECT}’ to sam@example.com?`);
    adminSendEmailTemplate.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { "fields.firstName": "Remove line breaks and special characters." }),
    );
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Their first name: Remove line breaks and special characters.");
    await waitFor(() => expect(within(form).getByLabelText("Their first name")).toHaveFocus());
  });

  it("switches templates: an optional first name, and the preview without one", async () => {
    const form = await renderForm();
    fireEvent.click(within(form).getByLabelText(/Before your first event/));
    expect(within(form).getByLabelText("Their first name (optional)")).toBeInTheDocument();
    expect(within(form).queryByLabelText("Your name")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(adminPreviewEmailTemplate).toHaveBeenCalledWith(
        { templateId: "organiser-next-steps", to: "", fields: { firstName: "" } },
        expect.any(Function),
        expect.any(AbortSignal),
      ),
    );
  });

  it("offers Try again when the templates don't load", async () => {
    adminListEmailTemplates.mockRejectedValueOnce(new ApiError(500, "Something went wrong."));
    render(
      <FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}>
        <AdminOwnerProvider>
          <SendEmailForm />
        </AdminOwnerProvider>
      </FakeAuthProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("form", { name: "Send an email" })).toBeInTheDocument();
  });
});
