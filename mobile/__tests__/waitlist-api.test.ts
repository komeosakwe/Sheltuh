import { ApiError, INCOMPLETE_MESSAGE, OFFLINE_MESSAGE, RequestAbortedError } from "~/api/client";
import { getWaitlistStatus, joinWaitlist, leaveWaitlist, toWaitlistError, WaitlistError, waitlistErrorKind } from "~/api/waitlist";
import { eventId, fakeApi } from "./fan-fixtures";

const EVENT = eventId(1);
const failing = (error: unknown) => fakeApi(() => Promise.reject(error));

describe("the waitlist's API calls", () => {
  it("reads the status with the account's token, the address masked only when on the list", async () => {
    const joined = fakeApi(() => ({ joined: true, maskedEmail: "f***@example.com" }));
    await expect(getWaitlistStatus(joined, EVENT)).resolves.toEqual({ joined: true, maskedEmail: "f***@example.com" });
    expect(joined.calls).toEqual([{ path: `/events/${EVENT}/waitlist/status`, options: { signal: undefined } }]);
    // The token goes: auth isn't turned off.
    expect(joined.calls[0]?.options.auth).toBeUndefined();

    await expect(getWaitlistStatus(fakeApi(() => ({ joined: false })), EVENT)).resolves.toEqual({ joined: false });
  });

  it("joins with an empty body, never an email: the account's verified address joins at once", async () => {
    const api = fakeApi(() => ({ status: "joined", maskedEmail: "f***@example.com", alreadyJoined: false }));
    await expect(joinWaitlist(api, EVENT)).resolves.toEqual({ status: "joined", maskedEmail: "f***@example.com", alreadyJoined: false });
    expect(api.calls[0]).toMatchObject({ path: `/events/${EVENT}/waitlist`, options: { method: "POST", body: {} } });
    expect(JSON.stringify(api.calls[0]?.options.body)).not.toContain("email");
    expect(api.calls[0]?.options.auth).toBeUndefined();

    const again = fakeApi(() => ({ status: "joined", maskedEmail: "f***@example.com", alreadyJoined: true }));
    await expect(joinWaitlist(again, EVENT)).resolves.toMatchObject({ alreadyJoined: true });
  });

  it("passes on the 202's confirmation link and how long it lasts", async () => {
    const api = fakeApi(() => ({ status: "confirmation_sent", expiresInHours: 24 }));
    await expect(joinWaitlist(api, EVENT)).resolves.toEqual({ status: "confirmation_sent", expiresInHours: 24 });
  });

  it("leaves with DELETE's 204", async () => {
    const api = fakeApi(() => undefined);
    await expect(leaveWaitlist(api, EVENT)).resolves.toBeUndefined();
    expect(api.calls[0]).toMatchObject({ path: `/events/${EVENT}/waitlist`, options: { method: "DELETE", noContent: true } });
  });

  it("never puts an id that isn't a uuid into a path", async () => {
    const api = fakeApi(() => ({}));
    for (const bad of ["../me", "abc", `${EVENT}/x`, ""]) {
      await expect(getWaitlistStatus(api, bad)).rejects.toMatchObject({ name: "WaitlistError", kind: "not-found", status: undefined });
      await expect(joinWaitlist(api, bad)).rejects.toMatchObject({ kind: "not-found" });
      // Leaving can't find an entry for it either: done, as the API answers.
      await expect(leaveWaitlist(api, bad)).resolves.toBeUndefined();
    }
    expect(api.calls).toHaveLength(0);
  });

  it("refuses an answer that isn't the route's shape (a captive portal's JSON) as incomplete", async () => {
    for (const answer of [{}, { joined: "yes" }, { joined: true }, []]) {
      await expect(getWaitlistStatus(fakeApi(() => answer), EVENT)).rejects.toMatchObject({ kind: "failed", status: 0, message: INCOMPLETE_MESSAGE });
    }
    for (const answer of [{}, { status: "joined" }, { status: "confirmation_sent" }, { status: "left" }]) {
      await expect(joinWaitlist(fakeApi(() => answer), EVENT)).rejects.toMatchObject({ kind: "failed", status: 0, message: INCOMPLETE_MESSAGE });
    }
  });

  it("says what each refusal means, keeping the server's words and Retry-After", async () => {
    const closed = "The waitlist for this event is closed.";
    await expect(joinWaitlist(failing(new ApiError(409, closed)), EVENT)).rejects.toMatchObject({ kind: "closed", status: 409, message: closed });
    await expect(joinWaitlist(failing(new ApiError(404, "Event not found.")), EVENT)).rejects.toMatchObject({ kind: "not-found", status: 404 });
    await expect(joinWaitlist(failing(new ApiError(401, "Sign in required.")), EVENT)).rejects.toMatchObject({ kind: "signed-out", status: 401 });
    const busy = new ApiError(503, "The waitlist is busy right now. Try again in a few minutes.", undefined, undefined, 60_000);
    await expect(joinWaitlist(failing(busy), EVENT)).rejects.toMatchObject({ kind: "busy", status: 503, retryAfterMs: 60_000, message: busy.message });
    await expect(leaveWaitlist(failing(new ApiError(0, OFFLINE_MESSAGE)), EVENT)).rejects.toMatchObject({ kind: "failed", status: 0, message: OFFLINE_MESSAGE });
  });

  it("reads a 400 for the email as an account whose email isn't confirmed (the server needs an address)", async () => {
    const unconfirmed = new ApiError(400, "Please fix the highlighted fields.", { email: "This field is required." });
    await expect(joinWaitlist(failing(unconfirmed), EVENT)).rejects.toMatchObject({ kind: "unconfirmed", status: 400 });
    expect(waitlistErrorKind(new ApiError(400, "Bad request."))).toBe("failed");
  });

  it("lets the caller's own cancel through as it came", async () => {
    const cancelled = new RequestAbortedError();
    await expect(getWaitlistStatus(failing(cancelled), EVENT)).rejects.toBe(cancelled);
    expect(toWaitlistError(cancelled)).toBe(cancelled);
    const own = new WaitlistError("closed", "Closed.");
    expect(toWaitlistError(own)).toBe(own);
    expect(toWaitlistError("odd")).toMatchObject({ kind: "failed", message: "Something went wrong." });
  });
});
