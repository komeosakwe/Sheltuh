// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.doUnmock("@/lib/door-app");
  vi.unstubAllEnvs();
});

async function renderHelp(name: string) {
  const { default: HelpPage } = await import("@/app/help/page");
  render(<HelpPage />);
  const section = screen.getByRole("heading", { name }).closest("section");
  if (!section) throw new Error(`${name} not rendered`);
  return section;
}
const renderDoorHelp = () => renderHelp("How do I check tickets at the door?");

describe("/help — checking tickets at the door", () => {
  it("says where Door check-in is in the app, how to look after door phones, and that the app is coming", async () => {
    const section = await renderDoorHelp();
    expect(section).toHaveAttribute("id", "door-app");
    expect(section).toHaveTextContent("Once you have the app, open Me, then Door check-in");
    expect(section).not.toHaveTextContent("Sheltüh Door");
    expect(section).toHaveTextContent("Sign in on each door phone yourself, and don’t share your password.");
    expect(section).toHaveTextContent("sign in with your email and password, not Google");
    expect(section).toHaveTextContent("either signs out every phone. What Door check-in saved on it stays there, encrypted");
    expect(section).toHaveTextContent("Door check-in is in the Sheltüh app. It’s coming soon to the App Store and Google Play.");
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
    expect(section).toHaveTextContent("Door check-in is in the Sheltüh app. Get it on the App Store or Google Play.");
    expect(section).not.toHaveTextContent("coming soon");
  });
});

describe("/help — deleting your account", () => {
  it("on: do it on the site, or in the app if you have it", async () => {
    vi.stubEnv("ACCOUNT_DELETION", "1");
    const section = await renderHelp("How do I delete my account?");
    expect(within(section).getByRole("link", { name: "Delete your account" })).toHaveAttribute("href", "/account/delete");
    expect(section).toHaveTextContent("If you have the Sheltüh app, you can also open Me, then the menu (⋯), Account and Delete account.");
    expect(section).not.toHaveTextContent("support@sheltuh.com.au");
  });

  it("off (the default): support does it", async () => {
    vi.stubEnv("ACCOUNT_DELETION", undefined);
    const section = await renderHelp("How do I delete my account?");
    expect(section).toHaveTextContent("Email support@sheltuh.com.au from the address on your account. We’ll confirm it’s you, then delete it.");
    expect(section).not.toHaveTextContent(/app|Settings|before you confirm/);
  });
});
