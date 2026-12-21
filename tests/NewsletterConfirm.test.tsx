// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewsletterConfirm from "@/components/newsletter/NewsletterConfirm";
import { ApiError } from "@/lib/api/client";

/*
 * /newsletter/confirm#token=…, the footer's double opt-in: nothing is posted
 * until Confirm is pressed, the token leaves the address bar, and every
 * outcome is a focused heading.
 */

const confirmNewsletter = vi.fn();
vi.mock("@/lib/api/newsletter", () => ({
  confirmNewsletter: (...args: unknown[]) => confirmNewsletter(...args),
}));

const { api } = vi.hoisted(() => ({ api: { configured: true } }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return api.configured;
  },
}));

const TOKEN = "Z".repeat(40) + "a_-";

function at(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  api.configured = true;
  confirmNewsletter.mockReset();
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("/newsletter/confirm", () => {
  it("posts nothing until Confirm, drops the token from the URL, then says You're on the list (focused)", async () => {
    at(`/newsletter/confirm#token=${TOKEN}`);
    confirmNewsletter.mockResolvedValue({ status: "subscribed" });
    render(
      <StrictMode>
        <NewsletterConfirm />
      </StrictMode>,
    );
    const button = await screen.findByRole("button", { name: "Confirm" });
    expect(screen.getByRole("heading", { level: 1, name: "Confirm your weekly email" })).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/newsletter/confirm");
    expect(confirmNewsletter).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(confirmNewsletter).toHaveBeenCalledTimes(1);
    expect(confirmNewsletter).toHaveBeenCalledWith(TOKEN);
    const heading = await screen.findByRole("heading", { name: "You’re on the list" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole("link", { name: "See what’s on now" })).toHaveAttribute("href", "/events");
  });

  it("an incomplete link says so (focused), with no button and nothing posted", async () => {
    at("/newsletter/confirm#token=short");
    render(<NewsletterConfirm />);
    const heading = await screen.findByRole("heading", { name: "This link is incomplete" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(confirmNewsletter).not.toHaveBeenCalled();
  });

  it.each([
    [
      new ApiError(410, "This link has expired.", undefined, { code: "newsletter_link_expired" }),
      "This link has expired",
      "Sign up again at the bottom of any page.",
      false,
    ],
    [
      new ApiError(409, "This link has already been used.", undefined, { code: "newsletter_link_used" }),
      "This link has already been used",
      "Each link works once. To sign up again, use the form at the bottom of any page.",
      false,
    ],
    [new ApiError(404, "This link isn't valid."), "This link isn’t valid", "Links work for 72 hours: for an older one, sign up again", false],
    [new ApiError(400, "This link is incomplete.", { token: "x" }), "This link isn’t valid", "Open it straight from your email", false],
    [
      new ApiError(503, "unavailable", undefined, { code: "newsletter_unavailable" }),
      "Email sign-up isn’t available right now",
      "Try again later.",
      true,
    ],
    [new ApiError(500, "boom"), "Something went wrong", "We couldn’t confirm your sign-up just now.", true],
  ])("explains %s", async (err, title, message, retry) => {
    at(`/newsletter/confirm#token=${TOKEN}`);
    confirmNewsletter.mockRejectedValue(err);
    render(<NewsletterConfirm />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    const heading = await screen.findByRole("heading", { name: title });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(screen.queryByRole("button", { name: "Try again" }) !== null).toBe(retry);
  });

  it("Try again posts the same token again", async () => {
    at(`/newsletter/confirm#token=${TOKEN}`);
    confirmNewsletter.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValueOnce({ status: "subscribed" });
    render(<NewsletterConfirm />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "You’re on the list" })).toBeInTheDocument();
    expect(confirmNewsletter.mock.calls).toEqual([[TOKEN], [TOKEN]]);
  });

  it("demo: says email links work on the live site, and posts nothing", () => {
    api.configured = false;
    at(`/newsletter/confirm#token=${TOKEN}`);
    render(<NewsletterConfirm />);
    expect(screen.getByRole("note")).toHaveTextContent("Email links work on the live site.");
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(confirmNewsletter).not.toHaveBeenCalled();
  });
});
