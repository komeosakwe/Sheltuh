// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.doUnmock("@/lib/door-app");
});

async function renderHelp() {
  const { default: HelpPage } = await import("@/app/help/page");
  render(<HelpPage />);
  const section = screen.getByRole("heading", { name: "Sheltüh Door app" }).closest("section");
  if (!section) throw new Error("Door app section not rendered");
  return section;
}

describe("/help — Sheltüh Door app", () => {
  it("says what the app is, to sign door phones in yourself, and where to get it (no links until the listings exist)", async () => {
    const section = await renderHelp();
    expect(section).toHaveAttribute("id", "door-app");
    expect(section).toHaveTextContent("Sheltüh Door is our phone app for checking tickets at your event’s door.");
    expect(section).toHaveTextContent("Sign in on each door phone yourself, and don’t share your password.");
    expect(section).toHaveTextContent("Coming soon to the App Store and Google Play.");
    expect(section).toHaveTextContent("either ends every phone’s session. What the app saved on a phone stays there, encrypted");
    expect(within(section).queryByRole("link", { name: /App Store|Google Play/ })).toBeNull();
    expect(within(section).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
    expect(within(section).getByRole("link", { name: "Delete your account" })).toHaveAttribute("href", "/account/delete");
  });

  it("links the stores once their addresses are set", async () => {
    vi.doMock("@/lib/door-app", () => ({
      DOOR_APP_STORE_LINKS: { appStore: "https://apps.apple.com/app/id1", googlePlay: "https://play.google.com/store/apps/details?id=x" },
    }));
    const section = await renderHelp();
    expect(within(section).getByRole("link", { name: "the App Store" })).toHaveAttribute("href", "https://apps.apple.com/app/id1");
    expect(within(section).getByRole("link", { name: "Google Play" })).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=x",
    );
    expect(section).not.toHaveTextContent("Coming soon");
  });
});
