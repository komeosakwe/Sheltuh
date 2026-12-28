// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HelpPage from "@/app/help/page";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("/help — How do I delete my account?", () => {
  it("with deletion switched on: the owner's answer, word for word, with a link to the page", () => {
    vi.stubEnv("ACCOUNT_DELETION", "1");
    render(<HelpPage />);
    const section = screen.getByRole("heading", { name: "How do I delete my account?" }).closest("section");
    if (!section) throw new Error("the answer isn't rendered");
    expect(section).toHaveAttribute("id", "delete-account");
    expect(section.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Go to Delete your account (Settings, then Delete your account). It says what’s deleted and what’s kept before you confirm. Tickets you’ve bought still work from your emails.",
    );
    expect(within(section).getByRole("link", { name: "Delete your account" })).toHaveAttribute("href", "/account/delete");
  });

  it("with deletion switched off (the default): no such question, since you can't yet", () => {
    render(<HelpPage />);
    expect(screen.queryByRole("heading", { name: "How do I delete my account?" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Still stuck?" })).toBeInTheDocument();
  });
});
