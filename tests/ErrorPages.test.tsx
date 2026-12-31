// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PageError from "@/app/error";

const captureException = vi.fn();
vi.mock("@/lib/sentry/client", () => ({ captureException: (error: unknown) => captureException(error) }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  captureException.mockReset();
});

describe("the error page", () => {
  it("says what happened, with Try again and a way out, never the error's own message", () => {
    const retry = vi.fn();
    render(<PageError error={Object.assign(new Error("secret detail"), { digest: "4180215" })} retry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This page didn’t load properly.");
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See what’s on" })).toHaveAttribute("href", "/events");
    expect(screen.getByText("4180215")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("secret detail");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("copes with a thrown value that isn't an Error", () => {
    render(<PageError error="nope" retry={() => {}} />);
    expect(screen.queryByText(/Reference for support/)).toBeNull();
  });

  it("reports to Sentry only when it's switched on", async () => {
    const error = new Error("boom");
    const { unmount } = render(<PageError error={error} retry={() => {}} />);
    unmount();
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@example.test/1");
    render(<PageError error={error} retry={() => {}} />);
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledWith(error));
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});
