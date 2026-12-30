// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AccountLoadFailed from "@/components/auth/AccountLoadFailed";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

afterEach(cleanup);

describe("AccountLoadFailed", () => {
  it("says nothing while the account loaded (or is loading)", () => {
    const { container } = render(
      <FakeAuthProvider value={fakeAuthValue({ status: "loading" })}>
        <AccountLoadFailed />
      </FakeAuthProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("a stored session that couldn't be restored: an alert, and Try again tries the download again", () => {
    const retryAccountLoad = vi.fn();
    render(
      <FakeAuthProvider value={fakeAuthValue({ status: "loading", accountLoadFailed: true, retryAccountLoad })}>
        <AccountLoadFailed />
      </FakeAuthProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load your account. Check your connection and try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retryAccountLoad).toHaveBeenCalledTimes(1);
  });
});
