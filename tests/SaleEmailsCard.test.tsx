// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SaleEmailsCard from "@/components/dashboard/SaleEmailsCard";
import { ApiError } from "@/lib/api/client";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const getSaleEmails = vi.fn();
const setSaleEmails = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  getSaleEmails: (...args: unknown[]) => getSaleEmails(...args),
  setSaleEmails: (...args: unknown[]) => setSaleEmails(...args),
}));

const scrollIntoView = vi.fn();

beforeEach(() => {
  getSaleEmails.mockReset().mockResolvedValue({ available: true, enabled: true });
  setSaleEmails.mockReset().mockImplementation(async (enabled: boolean) => ({ available: true, enabled }));
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
  window.location.hash = "";
});
afterEach(cleanup);

const auth = fakeAuthValue();
const renderCard = () =>
  render(
    <FakeAuthProvider value={auth}>
      <SaleEmailsCard className="card" />
    </FakeAuthProvider>,
  );
const theSwitch = () => screen.findByRole("switch", { name: "Sale emails" });

describe("SaleEmailsCard", () => {
  it("shows the switch as it's set, saying what it does and where the emails go", async () => {
    renderCard();
    expect((await theSwitch()).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("region", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByText("We email organiser@example.com when tickets to your events sell. Sales close together share one email.")).toBeTruthy();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("turns off and on again at once, saying so", async () => {
    renderCard();
    fireEvent.click(await theSwitch());
    expect((await theSwitch()).getAttribute("aria-checked")).toBe("false");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Sale emails are off."));
    fireEvent.click(await theSwitch());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Sale emails are on."));
    expect(setSaleEmails.mock.calls.map(([enabled]) => enabled)).toEqual([false, true]);
  });

  it("a second press while it's saving does nothing", async () => {
    let finish: (value: unknown) => void = () => {};
    setSaleEmails.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    renderCard();
    fireEvent.click(await theSwitch());
    fireEvent.click(await theSwitch());
    expect(setSaleEmails).toHaveBeenCalledTimes(1);
    finish({ available: true, enabled: false });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Sale emails are off."));
  });

  it("goes back, with the reason, when it's refused or can't be reached", async () => {
    renderCard();
    setSaleEmails.mockRejectedValueOnce(new ApiError(429, "Too many changes. Try again later."));
    fireEvent.click(await theSwitch());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Too many changes. Try again later."));
    expect((await theSwitch()).getAttribute("aria-checked")).toBe("true");
    setSaleEmails.mockRejectedValueOnce(new ApiError(500, "Something went wrong."));
    fireEvent.click(await theSwitch());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Couldn’t change it. Try again."));
    expect((await theSwitch()).getAttribute("aria-checked")).toBe("true");
  });

  it("shows nothing while the server can't send them yet", async () => {
    getSaleEmails.mockResolvedValue({ available: false, enabled: false });
    const { container } = renderCard();
    await waitFor(() => expect(getSaleEmails).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.innerHTML).toBe("");
  });

  it("says so when the setting can't be loaded, without a switch that might be wrong", async () => {
    getSaleEmails.mockRejectedValue(new ApiError(500, "Something went wrong."));
    renderCard();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn’t load this setting. Refresh the page to try again.");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("opened from an email's link, it goes to the card once it's there", async () => {
    window.location.hash = "#sale-emails";
    renderCard();
    await theSwitch();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Notifications" })));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
  });
});
