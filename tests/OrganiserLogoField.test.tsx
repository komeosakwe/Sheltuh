// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganiserLogoField, {
  LOGO_FIELD_TITLE,
  LOGO_REQUIRED_HINT,
  LOGO_SIGN_IN_IN_PLACE,
} from "@/components/dashboard/OrganiserLogoField";
import { logoErrorMessage, logoFileError } from "@/components/dashboard/organiser-image-upload";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ApiError } from "@/lib/api/client";
import type { OrganiserRecord } from "@/lib/api/types";
import { ADD_LOGO_HREF } from "@/lib/organiser-profile";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { ImageError } from "@/lib/image";
import { callsTokenFirst, fakeAuthValue, FakeAuthProvider, switchableSession } from "./test-utils/fakeAuth";

const uploadOrganiserLogo = vi.fn();
const deleteOrganiserLogo = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  uploadOrganiserLogo: (...args: unknown[]) => uploadOrganiserLogo(...args),
  deleteOrganiserLogo: (...args: unknown[]) => deleteOrganiserLogo(...args),
}));
const announceOrganiserChange = vi.fn();
vi.mock("@/lib/auth/useOrganiser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/useOrganiser")>()),
  announceOrganiserChange: (...args: unknown[]) => announceOrganiserChange(...args),
}));
const prepareEventImage = vi.fn();
vi.mock("@/lib/image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image")>()),
  prepareEventImage: (...args: unknown[]) => prepareEventImage(...args),
}));

const LOGO_URL = "/api/organisers/org-1/logo?v=1730000000000";
const RECORD: OrganiserRecord = {
  ownerUserId: "user-1",
  organiserId: "org-1",
  displayName: "Northside Noise",
  contactEmail: "org@example.com",
  description: "Loud nights in small rooms.",
  categories: ["live-music"],
  status: "approved",
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
};
/** What lib/image.ts hands back: the shrunk image that's actually sent. */
const PREPARED = new Blob(["shrunk"], { type: "image/jpeg" });

let blobCount = 0;
beforeEach(() => {
  for (const fn of [uploadOrganiserLogo, deleteOrganiserLogo, prepareEventImage, announceOrganiserChange]) fn.mockReset();
  prepareEventImage.mockResolvedValue(PREPARED);
  blobCount = 0;
  // The Profile page, where a "Sign in" link comes back to by default (the page it's on).
  window.history.replaceState(null, "", "/dashboard/profile");
  Object.assign(URL, {
    createObjectURL: vi.fn(() => `blob:${++blobCount}`),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(cleanup);

const OWNER = { userId: "user-1", email: "org@example.com" };
const OTHER = { userId: "user-2", email: "other@example.com" };

/** Mounted signed in as OWNER; the session can change under it (session.become) or be re-rendered as another account. */
function renderField(record: OrganiserRecord = RECORD, session = switchableSession(OWNER)) {
  const tree = (account: typeof OWNER) => (
    <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...account, ...session.auth })}>
      <OrganiserLogoField organiser={record} />
    </FakeAuthProvider>
  );
  const view = render(tree(OWNER));
  return { ...view, renderAs: (account: typeof OWNER) => view.rerender(tree(account)) };
}

/** The token the given API mock's last call would send: its last argument is the token getter. */
function sentToken(mock: ReturnType<typeof vi.fn>): Promise<string> {
  const args = mock.mock.lastCall ?? [];
  const getToken = args[args.length - 1];
  if (typeof getToken !== "function") throw new Error("No token getter passed");
  return (getToken as () => Promise<string>)();
}

function picker(): HTMLElement {
  return screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });
}

function pick(file: File) {
  fireEvent.change(picker(), { target: { files: [file] } });
}

function statusText(): string {
  return screen
    .getAllByRole("status")
    .map((s) => s.textContent)
    .join(" | ");
}

const png = () => new File(["x"], "logo.png", { type: "image/png" });

describe("OrganiserLogoField", () => {
  it("is the target of every Add logo link (id logo)", () => {
    const { container } = renderField();
    expect(new URL(ADD_LOGO_HREF, "http://x").hash).toBe("#logo");
    expect(container.querySelector("#logo")).toBe(container.querySelector("[data-organiser-logo-field]"));
  });

  it("starts empty: a placeholder, a named file picker styled as a button, the rules, and no Remove", () => {
    renderField();
    expect(screen.getByText("No picture yet")).toBeInTheDocument();
    const input = picker();
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("accept", "image/jpeg,image/png,image/webp");
    expect(input).toHaveClass("sr-only");
    expect(input).toHaveAccessibleName(`${LOGO_FIELD_TITLE} Choose a picture`);
    expect(screen.getByText("Choose a picture")).toHaveClass("min-h-11");
    // Required while there's none, and what for, said with the rules.
    expect(input).toBeRequired();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input.getAttribute("aria-describedby")).toBe("organiser-logo-required organiser-logo-hint");
    expect(input).toHaveAccessibleDescription(new RegExp(`^${LOGO_REQUIRED_HINT}`));
    expect(input).toHaveAccessibleDescription(/It’s public/);
    expect(input).toHaveAccessibleDescription(/Camera and location data is removed/);
    expect(input).toHaveAccessibleDescription(/Only upload a picture you have the rights to use\./);
    expect(screen.queryByRole("button", { name: "Remove picture" })).toBeNull();
  });

  it("a form's required error: shown under the field, the picker invalid and described by it, gone once there's a logo", async () => {
    uploadOrganiserLogo.mockResolvedValue({ ...RECORD, logoUrl: LOGO_URL });
    const onSaved = vi.fn();
    const session = switchableSession(OWNER);
    const tree = (error: string | null) => (
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER, ...session.auth })}>
        <OrganiserLogoField organiser={RECORD} error={error} onSaved={onSaved} />
      </FakeAuthProvider>
    );
    const view = render(tree("Add a profile picture to continue."));
    const input = picker();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toBe("organiser-logo-error organiser-logo-required organiser-logo-hint");
    expect(input).toHaveAccessibleDescription(/^Add a profile picture to continue\./);
    expect(screen.getByText("Add a profile picture to continue.")).toHaveClass("text-danger");

    pick(png());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ...RECORD, logoUrl: LOGO_URL }));
    view.rerender(tree("Add a profile picture to continue."));
    // A logo now: no error, not required (the saved one isn't the input's value), no "you need one" line.
    expect(screen.queryByText("Add a profile picture to continue.")).toBeNull();
    expect(picker()).not.toHaveAttribute("aria-invalid");
    expect(picker()).not.toBeRequired();
    expect(screen.queryByText(LOGO_REQUIRED_HINT)).toBeNull();
    expect(picker().getAttribute("aria-describedby")).toBe("organiser-logo-hint");
  });

  it("checks the type before shrinking or sending anything", () => {
    expect(logoFileError(new File(["x"], "a.gif", { type: "image/gif" }))).toBe("Choose a JPEG, PNG or WebP image.");
    expect(logoFileError(new File([], "a.png", { type: "image/png" }))).toMatch(/empty/);
    expect(logoFileError(png())).toBeNull();

    renderField();
    pick(new File(["x"], "a.heic", { type: "image/heic" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a JPEG, PNG or WebP image.");
    expect(prepareEventImage).not.toHaveBeenCalled();
    expect(uploadOrganiserLogo).not.toHaveBeenCalled();
  });

  it("shrinks the image, previews it while it uploads, then shows the stored logo", async () => {
    let resolve: (record: OrganiserRecord) => void = () => {};
    uploadOrganiserLogo.mockReturnValue(new Promise<OrganiserRecord>((r) => (resolve = r)));
    const { container } = renderField();
    const file = png();
    pick(file);

    expect(screen.getByRole("img", { name: "Your new profile picture, uploading" })).toHaveAttribute("src", "blob:1");
    expect(statusText()).toContain("Uploading your picture…");
    // Nothing busy around the status, which would hold it back (the picker says it's busy).
    expect(container.querySelector("[aria-busy]")).toBeNull();
    await waitFor(() => expect(uploadOrganiserLogo).toHaveBeenCalledWith(PREPARED, expect.any(Function)));
    await expect(sentToken(uploadOrganiserLogo)).resolves.toBe("user-1-token");
    expect(prepareEventImage).toHaveBeenCalledWith(file);
    // A second pick while one is uploading is ignored (the picker stays focusable).
    expect(picker()).toHaveAttribute("aria-disabled", "true");
    pick(png());
    expect(prepareEventImage).toHaveBeenCalledTimes(1);

    expect(announceOrganiserChange).not.toHaveBeenCalled();
    await act(async () => resolve({ ...RECORD, logoUrl: LOGO_URL }));
    expect(screen.getByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", LOGO_URL);
    // The dashboard's sidebar and rail (their own useOrganiser) take the saved record.
    expect(announceOrganiserChange).toHaveBeenCalledWith({ ...RECORD, logoUrl: LOGO_URL });
    expect(statusText()).toContain("Picture saved. It’s on your public profile now.");
    expect(picker()).toHaveAccessibleName(`${LOGO_FIELD_TITLE} Change picture`);
    expect(screen.getByRole("button", { name: "Remove picture" })).toBeInTheDocument();
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1"));
  });

  it.each([
    [new ApiError(413, "Too large."), "That image is over 2 MB, even after shrinking it. Choose a smaller one."],
    [new ApiError(429, "Slow down."), "You’ve changed your profile picture a lot today. Try again tomorrow."],
    [new ApiError(409, "Conflict."), "Your organiser profile changed while the picture was uploading, so it wasn’t saved. Reload the page"],
    [new ApiError(403, "Forbidden."), "Only approved organisers can add a profile picture. Reload the page"],
    [
      new ApiError(400, "Invalid.", { logo: "That file isn't a JPEG, PNG or WebP image." }),
      "That file isn't a JPEG, PNG or WebP image.",
    ],
    [new ApiError(400, "Invalid."), "We couldn’t use that file. Choose a JPEG, PNG or WebP image."],
    [new ApiError(503, "Busy."), "We’re busy processing images right now. Try again in a minute."],
    [
      new ApiError(0, "Couldn't reach the server. Check your connection and try again."),
      "Couldn't reach the server. Check your connection and try again.",
    ],
    [new ApiError(500, "Boom."), "Couldn’t upload that picture. Try again."],
  ])("explains a refused upload (%s)", async (err, message) => {
    uploadOrganiserLogo.mockRejectedValue(err);
    renderField();
    pick(png());
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(announceOrganiserChange).not.toHaveBeenCalled();
    // Nothing changed: still the empty placeholder, and the status says nothing stale.
    expect(screen.getByText("No picture yet")).toBeInTheDocument();
    expect(statusText()).toBe("");
  });

  it("says what's wrong when the image can't be shrunk, without sending it", async () => {
    prepareEventImage.mockRejectedValue(new ImageError("That image is too large. Choose one under 2 MB."));
    renderField();
    pick(png());
    expect(await screen.findByRole("alert")).toHaveTextContent("That image is too large. Choose one under 2 MB.");
    expect(uploadOrganiserLogo).not.toHaveBeenCalled();
  });

  it("an expired session offers Sign in, back to the profile page", async () => {
    uploadOrganiserLogo.mockRejectedValue(new SessionExpiredError());
    renderField();
    pick(png());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fdashboard%2Fprofile%23logo");
  });

  it("a returnTo: the Sign in link comes back there", async () => {
    uploadOrganiserLogo.mockRejectedValue(new SessionExpiredError());
    render(
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER })}>
        <OrganiserLogoField organiser={RECORD} returnTo={ADD_LOGO_HREF} />
      </FakeAuthProvider>,
    );
    pick(png());
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fdashboard%2Fprofile%23logo");
  });

  it("where the page signs in again itself (onSessionExpired): it's told, and there's no link away", async () => {
    uploadOrganiserLogo.mockRejectedValue(new SessionExpiredError());
    const onSessionExpired = vi.fn();
    render(
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER })}>
        <OrganiserLogoField organiser={RECORD} onSessionExpired={onSessionExpired} />
      </FakeAuthProvider>,
    );
    pick(png());
    // Not an alert: the page's own sign-in announces the expiry.
    expect(await screen.findByText(LOGO_SIGN_IN_IN_PLACE)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("the note goes once the page's sign-in has (sessionExpired back to false)", async () => {
    uploadOrganiserLogo.mockRejectedValue(new SessionExpiredError());
    const tree = (expired: boolean) => (
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER })}>
        <OrganiserLogoField organiser={RECORD} onSessionExpired={vi.fn()} sessionExpired={expired} />
      </FakeAuthProvider>
    );
    const view = render(tree(false));
    pick(png());
    await screen.findByText(LOGO_SIGN_IN_IN_PLACE);
    view.rerender(tree(true));
    expect(screen.getByText(LOGO_SIGN_IN_IN_PLACE)).toBeInTheDocument();
    view.rerender(tree(false));
    expect(screen.queryByText(LOGO_SIGN_IN_IN_PLACE)).toBeNull();
  });

  it("where a reload would lose work (unsavedWork): says to save first", async () => {
    uploadOrganiserLogo.mockRejectedValue(new ApiError(404, "Not found."));
    render(
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER })}>
        <OrganiserLogoField organiser={RECORD} unsavedWork />
      </FakeAuthProvider>,
    );
    pick(png());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t find your organiser profile. Save your draft, then reload the page and try again.",
    );
  });

  it("tells the page while it's busy, and when it's over", async () => {
    let resolve: (record: OrganiserRecord) => void = () => {};
    uploadOrganiserLogo.mockReturnValue(new Promise<OrganiserRecord>((r) => (resolve = r)));
    const onBusyChange = vi.fn();
    render(
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER })}>
        <OrganiserLogoField organiser={RECORD} onBusyChange={onBusyChange} savedMessage="Saved here." />
      </FakeAuthProvider>,
    );
    pick(png());
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(true));
    await act(async () => resolve({ ...RECORD, logoUrl: LOGO_URL }));
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    expect(onBusyChange).toHaveBeenCalledTimes(2);
    expect(statusText()).toContain("Saved here.");
  });

  it("follows the page's picture when it changes (one added, or gone, elsewhere)", () => {
    const tree = (record: OrganiserRecord) => (
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...OWNER })}>
        <OrganiserLogoField organiser={record} />
      </FakeAuthProvider>
    );
    const view = render(tree(RECORD));
    expect(screen.getByText("No picture yet")).toBeInTheDocument();
    view.rerender(tree({ ...RECORD, logoUrl: LOGO_URL }));
    expect(screen.getByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", LOGO_URL);
    expect(picker()).not.toBeRequired();
    view.rerender(tree(RECORD));
    expect(screen.getByText("No picture yet")).toBeInTheDocument();
    expect(picker()).toBeRequired();
  });

  it("opened at #logo (every Add logo link), its picker is focused", () => {
    window.history.replaceState(null, "", ADD_LOGO_HREF);
    renderField();
    expect(picker()).toHaveFocus();
  });

  it("shows the saved logo and removes it, returning focus to the picker", async () => {
    deleteOrganiserLogo.mockResolvedValue({ ...RECORD });
    renderField({ ...RECORD, logoUrl: LOGO_URL });
    expect(screen.getByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", LOGO_URL);
    expect(picker()).toHaveAccessibleName(`${LOGO_FIELD_TITLE} Change picture`);

    fireEvent.click(screen.getByRole("button", { name: "Remove picture" }));
    await waitFor(() => expect(deleteOrganiserLogo).toHaveBeenCalledWith(expect.any(Function)));
    await expect(sentToken(deleteOrganiserLogo)).resolves.toBe("user-1-token");
    await waitFor(() => expect(screen.getByText("No picture yet")).toBeInTheDocument());
    expect(statusText()).toContain(`Picture removed. ${LOGO_REQUIRED_HINT}`);
    expect(announceOrganiserChange).toHaveBeenCalledWith({ ...RECORD });
    expect(picker()).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Remove picture" })).toBeNull();
  });

  it("keeps the logo when removing fails, and says so", async () => {
    deleteOrganiserLogo.mockRejectedValue(new ApiError(500, "Boom."));
    renderField({ ...RECORD, logoUrl: LOGO_URL });
    fireEvent.click(screen.getByRole("button", { name: "Remove picture" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t remove your picture. Try again.");
    expect(screen.getByRole("img", { name: "Your profile picture" })).toBeInTheDocument();
  });

  it("says when the saved logo can't be shown, and still offers Remove", () => {
    renderField({ ...RECORD, logoUrl: LOGO_URL });
    act(() => {
      screen.getByRole("img", { name: "Your profile picture" }).dispatchEvent(new Event("error"));
    });
    expect(screen.getByText("Couldn’t show your picture")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove picture" })).toBeInTheDocument();
  });

  describe("only ever as the account it was opened as", () => {
    it("someone else signed in mid-upload (another tab, while the logo was being shrunk): refused, never sent as them", async () => {
      const session = switchableSession(OWNER);
      const tokens: string[] = [];
      prepareEventImage.mockImplementation(async () => {
        session.become(OTHER); // After the pick, before the upload asks for its token.
        return PREPARED;
      });
      uploadOrganiserLogo.mockImplementation(async (_image: Blob, getToken: () => Promise<string>) => {
        tokens.push(await getToken());
        return { ...RECORD, logoUrl: LOGO_URL };
      });
      renderField(RECORD, session);
      pick(png());
      expect(await screen.findByRole("alert")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
      expect(tokens).toEqual([]);
      expect(session.auth.getAccessTokenFor).toHaveBeenCalledWith({ userId: OWNER.userId, email: OWNER.email });
      expect(screen.getByText("No picture yet")).toBeInTheDocument();
      expect(statusText()).toBe("");
    });

    it("someone else signed in mid-removal: refused, never sent as them", async () => {
      const session = switchableSession(OWNER);
      deleteOrganiserLogo.mockImplementation((...args: unknown[]) => {
        session.become(OTHER);
        return callsTokenFirst(RECORD)(...args);
      });
      renderField({ ...RECORD, logoUrl: LOGO_URL }, session);
      fireEvent.click(screen.getByRole("button", { name: "Remove picture" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
      expect(screen.getByRole("img", { name: "Your profile picture" })).toBeInTheDocument();
      expect(statusText()).toBe("");
    });

    it("already signed in as someone else when a logo is chosen or Remove pressed: refused without shrinking or sending", () => {
      const session = switchableSession(OWNER);
      const { renderAs } = renderField({ ...RECORD, logoUrl: LOGO_URL }, session);
      session.become(OTHER);
      renderAs(OTHER);
      pick(png());
      expect(screen.getByRole("alert")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fdashboard%2Fprofile%23logo");
      fireEvent.click(screen.getByRole("button", { name: "Remove picture" }));
      expect(screen.getByRole("alert")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
      expect(prepareEventImage).not.toHaveBeenCalled();
      expect(uploadOrganiserLogo).not.toHaveBeenCalled();
      expect(deleteOrganiserLogo).not.toHaveBeenCalled();
      expect(session.auth.getAccessTokenFor).not.toHaveBeenCalled();
    });
  });
});

describe("logoErrorMessage", () => {
  it("treats a refused token (401) like an expired session: signing in helps, trying again doesn't", () => {
    expect(logoErrorMessage(new ApiError(401, "Unauthorized"), "fallback")).toBe(SESSION_EXPIRED_MESSAGE);
  });
});
