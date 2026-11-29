import { act, renderHook, waitFor } from "@testing-library/react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { useDoorEvents, type DoorEventsState } from "~/door/useDoorEvents";
import { eventUuid, summaryItem } from "./fixtures";

const NOW = Date.parse("2026-11-28T09:00:00.000Z");

/** An API that answers each page with `answer` (by default a page saying there's more). */
function pagedApi() {
  const paths: string[] = [];
  const page = async (): Promise<unknown> => ({ items: [summaryItem({ eventId: eventUuid(paths.length) })], nextCursor: `c${paths.length}`, counts: {} });
  const control = { answer: page };
  const api: ApiClient = {
    origin: "https://sheltuh.example",
    assetUrl: () => undefined,
    request: async <T,>(path: string) => {
      paths.push(path);
      return (await control.answer()) as T;
    },
  };
  return { api, paths, control };
}

const ready = (state: DoorEventsState) => state.status === "ready";

describe("the door picker's events", () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] }));
  afterEach(() => jest.useRealTimers());

  it("checks the session when loading more answers 401, as the first load does", async () => {
    const { api, control } = pagedApi();
    const { result } = await renderHook(() => useDoorEvents(api, false, NOW));
    await waitFor(() => expect(ready(result.current.state)).toBe(true));
    control.answer = () => Promise.reject(new ApiError(401, "Sign in."));
    await act(async () => result.current.loadMore());
    await waitFor(() => expect(result.current.state).toEqual({ status: "session-check" }));
  });

  it("says a failed load-more under the list when the connection failed", async () => {
    const { api, control } = pagedApi();
    const { result } = await renderHook(() => useDoorEvents(api, false, NOW));
    await waitFor(() => expect(ready(result.current.state)).toBe(true));
    control.answer = () => Promise.reject(new ApiError(0, "Couldn’t reach Sheltüh."));
    await act(async () => result.current.loadMore());
    await waitFor(() => expect(result.current.state).toMatchObject({ status: "ready", moreError: "Couldn’t reach Sheltüh.", loadingMore: false }));
  });

  it("doesn't load more while a reload is running", async () => {
    const { api, paths, control } = pagedApi();
    const { result } = await renderHook(() => useDoorEvents(api, false, NOW));
    await waitFor(() => expect(ready(result.current.state)).toBe(true));
    // There is a continuation, so only the refresh guard can stop Load more below.
    expect(result.current.state).toMatchObject({ status: "ready", more: expect.anything() });
    const firstPages = paths.length;
    // A reload starts; until it lands the list is refreshing.
    let release: () => void = () => undefined;
    control.answer = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return { items: [], counts: {} };
    };
    await act(async () => result.current.reload());
    expect(result.current.state).toMatchObject({ status: "ready", refreshing: true });
    await act(async () => result.current.loadMore());
    expect(result.current.state).toMatchObject({ loadingMore: false });
    // Only the reload's own first page was asked for.
    expect(paths).toHaveLength(firstPages + 1);
    await act(async () => release());
  });

  it("doesn't load more from the old list while a load for a new account scope runs", async () => {
    const { api, paths, control } = pagedApi();
    const { result, rerender } = await renderHook(({ isAdmin }: { isAdmin: boolean }) => useDoorEvents(api, isAdmin, NOW), {
      initialProps: { isAdmin: false },
    });
    await waitFor(() => expect(ready(result.current.state)).toBe(true));
    expect(result.current.state).toMatchObject({ status: "ready", more: expect.anything() });
    const firstPages = paths.length;
    let release: () => void = () => undefined;
    control.answer = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return { items: [], counts: {} };
    };
    await rerender({ isAdmin: true });
    expect(result.current.state).toMatchObject({ status: "ready", refreshing: true });
    await act(async () => result.current.loadMore());
    expect(result.current.state).toMatchObject({ loadingMore: false });
    // Only the new scope's first load asked for anything.
    expect(paths.every((path, i) => i < firstPages || !path.includes("cursor="))).toBe(true);
    await act(async () => release());
  });
});
