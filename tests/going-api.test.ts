import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getExternalGoingSummary,
  getGoingSummary,
  setExternalGoing,
  setGoing,
  setInterested,
  unsetExternalGoing,
  unsetGoing,
  unsetInterested,
} from "@/lib/api/going";

const apiFetch = vi.fn<(path: string, options?: { method?: string }) => Promise<unknown>>();
vi.mock("@/lib/api/client", () => ({ apiFetch: (...args: [string, { method?: string }?]) => apiFetch(...args) }));

/** GET /going is shared at the CDN for up to a minute: after the viewer's own change it must be read past that copy. */
describe("lib/api/going.ts: the count after the viewer's own change", () => {
  const token = async () => "token";
  const lastPath = () => apiFetch.mock.calls.at(-1)![0];

  beforeEach(() => {
    vi.useFakeTimers();
    apiFetch.mockReset().mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["setGoing", setGoing, getGoingSummary, "going"],
    ["unsetGoing", unsetGoing, getGoingSummary, "going"],
    ["setInterested", setInterested, getGoingSummary, "going"],
    ["unsetInterested", unsetInterested, getGoingSummary, "going"],
    ["setExternalGoing", setExternalGoing, getExternalGoingSummary, "external-going"],
    ["unsetExternalGoing", unsetExternalGoing, getExternalGoingSummary, "external-going"],
  ] as const)("%s: a path of its own for a minute, then the shared one; other events never", async (name, change, read, route) => {
    const id = `event-${name}`;
    await read(id);
    expect(lastPath()).toBe(`/events/${id}/${route}`);
    await change(id, token);
    await read(id);
    expect(lastPath()).toBe(`/events/${id}/${route}?changed=${Date.now()}`);
    await read("another-event");
    expect(lastPath()).toBe(`/events/another-event/${route}`);
    vi.advanceTimersByTime(60_000);
    await read(id);
    expect(lastPath()).toBe(`/events/${id}/${route}`);
  });

  it("a change that failed may have gone through: read fresh too", async () => {
    apiFetch.mockRejectedValueOnce(new Error("timed out"));
    await expect(setGoing("event-failed", token)).rejects.toThrow("timed out");
    await getGoingSummary("event-failed");
    expect(lastPath()).toMatch(/\?changed=\d+$/);
  });
});
