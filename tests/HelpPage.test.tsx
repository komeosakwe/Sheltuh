// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.doUnmock("@/lib/door-app");
});

async function renderDoorHelp() {
  const { default: HelpPage } = await import("@/app/help/page");
  render(<HelpPage />);
  const section = screen.getByRole("heading", { name: "How do I check tickets at the door?" }).closest("section");
  if (!section) throw new Error("door section not rendered");
  return section;
}

describe("/help — checking tickets at the door", () => {
  it("says where Door check-in is in the app, how to look after door phones, and that the app is coming", async () => {
    const section = await renderDoorHelp();
    expect(section).toHaveAttribute("id", "door-app");
    expect(section).toHaveTextContent("Use Door check-in in the Sheltüh app: open Me, then Door check-in");
    expect(section).not.toHaveTextContent("Sheltüh Door");
    expect(section).toHaveTextContent("Sign in on each door phone yourself, and don’t share your password.");
    expect(section).toHaveTextContent("sign in with your email and password, not Google");
    expect(section).toHaveTextContent("either signs out every phone. What Door check-in saved on it stays there, encrypted");
    expect(section).toHaveTextContent("The app is coming soon to the App Store and Google Play.");
    expect(within(section).queryByRole("link", { name: /App Store|Google Play/ })).toBeNull();
    expect(within(section).getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy#door-app");
  });

  it("links the stores once their addresses are set", async () => {
    vi.doMock("@/lib/door-app", () => ({
      APP_STORE_LINKS: { appStore: "https://apps.apple.com/app/id1", googlePlay: "https://play.google.com/store/apps/details?id=x" },
    }));
    const section = await renderDoorHelp();
    expect(within(section).getByRole("link", { name: "the App Store" })).toHaveAttribute("href", "https://apps.apple.com/app/id1");
    expect(within(section).getByRole("link", { name: "Google Play" })).toHaveAttribute("href", "https://play.google.com/store/apps/details?id=x");
    expect(section).toHaveTextContent("Get the app on the App Store or Google Play.");
    expect(section).not.toHaveTextContent("coming soon");
  });
});
