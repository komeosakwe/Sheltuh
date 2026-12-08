import { act, renderHook } from "@testing-library/react-native";
import type { ApiClient } from "~/api/client";
import { useMyHost } from "~/fan/member/useMyHost";
import { useSavedEvents } from "~/fan/member/useSavedEvents";
import { eventCache } from "~/fan/event-cache";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import { fakeApi, publicEvent } from "./fan-fixtures";

/** A deferred answer, settled by the test. */
function later() {
  let resolve: (value: unknown) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise((yes, no) => ((resolve = yes), (reject = no)));
  return { promise, resolve, reject };
}

const host = (organiserId: string, displayName: string) => ({
  organiserId,
  displayName,
  contactEmail: "hello@example.com",
  description: "",
  categories: ["live-music"],
  status: "approved",
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
});

describe("useMyHost", () => {
  it("drops a read for the previous account: its late answer never shows for the next one", async () => {
    const answers: ReturnType<typeof later>[] = [];
    const api = fakeApi((path) => {
      if (path !== "/organisers/me") throw new Error(`unexpected ${path}`);
      const answer = later();
      answers.push(answer);
      return answer.promise;
    });
    const { result, rerender } = await renderHook(({ account }: { account: string }) => useMyHost(api, account, jest.fn()), {
      initialProps: { account: "fan-a" },
    });
    await act(async () => result.current.reload());
    expect(api.calls[0].options.signal?.aborted).toBe(false);

    await rerender({ account: "fan-b" });
    // A's read is abandoned the moment the account changes, before B reads anything.
    expect(api.calls[0].options.signal?.aborted).toBe(true);
    expect(result.current.state).toEqual({ status: "loading" });
    expect(result.current.refreshing).toBe(false);

    await act(async () => answers[0].resolve(host("11111111-1111-4111-8111-111111111111", "A's host")));
    expect(result.current.state).toEqual({ status: "loading" });

    await act(async () => result.current.reload());
    await act(async () => answers[1].resolve(host("22222222-2222-4222-8222-222222222222", "B's host")));
    expect(result.current.state).toMatchObject({ status: "host", host: { displayName: "B's host" } });
  });
});

describe("useSavedEvents", () => {
  beforeEach(() => eventCache.clear());

  it("a refresh during a next page, that fails, leaves the next page readable", async () => {
    let fail = false;
    const more: ReturnType<typeof later>[] = [];
    const api: ApiClient & { calls: { path: string }[] } = fakeApi((path) => {
      if (path === "/favourites") {
        if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
        return { items: [{ ...publicEvent(1), favouritedAt: "2026-11-10T00:00:00.000Z" }], nextCursor: "next-1" };
      }
      if (path === "/favourites?cursor=next-1") {
        const answer = later();
        more.push(answer);
        return answer.promise;
      }
      throw new Error(`unexpected ${path}`);
    });
    const { result } = await renderHook(() => useSavedEvents(api, "fan-a", jest.fn()));
    await act(async () => undefined);
    expect(result.current.state).toMatchObject({ status: "ready", nextCursor: "next-1" });

    await act(async () => result.current.loadMore());
    expect(result.current.state).toMatchObject({ loadingMore: true });

    fail = true;
    await act(async () => result.current.reload());
    expect(result.current.state).toMatchObject({ status: "ready", refreshing: false, refreshError: expect.any(String), loadingMore: false, moreError: null });

    // The list's end reads the next page again.
    await act(async () => result.current.loadMore());
    expect(api.calls.filter((call) => call.path === "/favourites?cursor=next-1")).toHaveLength(2);
    await act(async () => more[1].resolve({ items: [{ ...publicEvent(2), favouritedAt: "2026-11-09T00:00:00.000Z" }], nextCursor: null }));
    expect(result.current.state).toMatchObject({ status: "ready", loadingMore: false, nextCursor: null });
    if (result.current.state.status === "ready") expect(result.current.state.items).toHaveLength(2);
  });
});
