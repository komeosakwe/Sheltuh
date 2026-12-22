import { act, renderHook } from "@testing-library/react-native";
import { ApiError } from "~/api/client";
import type { SessionCheck } from "~/auth/AuthProvider";
import { useAccountDeletion } from "~/fan/delete-account/useAccountDeletion";
import type { AccountDeletionState } from "~/shared";
import { fakeApi } from "./fan-fixtures";

const STATE: AccountDeletionState = { mode: "delete", recentSignIn: true, withdrawsBuyerDetails: true, upcoming: { bought: 0, received: 0 } };

/** A promise and its resolve and reject, for an answer that waits until the test says. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The API whose GETs answer, in turn, the promises `answers` hands out (the first: the mount's read). */
function apiAnswering(answers: () => Promise<unknown>) {
  return fakeApi(() => answers());
}

async function mountHook(api: ReturnType<typeof fakeApi>, recheck: () => Promise<SessionCheck>, userId: string | null = "u") {
  const onSignedOut = jest.fn();
  const hook = await renderHook(({ user }: { user: string | null }) => useAccountDeletion(api, user, { recheck, onSignedOut }), {
    initialProps: { user: userId },
  });
  return { ...hook, onSignedOut };
}

describe("useAccountDeletion's reload", () => {
  it("resolves to the new state", async () => {
    const { result } = await mountHook(
      apiAnswering(async () => STATE),
      async () => "signed-in",
    );
    // Asked inside act, awaited outside it (its read only starts once act has rendered the new version).
    let reloading: Promise<AccountDeletionState | null> = Promise.resolve(null);
    await act(async () => {
      reloading = result.current.reload();
    });
    const found = await reloading;
    expect(found).toEqual(STATE);
  });

  it("resolves to null when its read ends in a 401 and the session is over (no answer to settle)", async () => {
    let calls = 0;
    const { result, onSignedOut } = await mountHook(
      apiAnswering(async () => {
        calls += 1;
        if (calls > 1) throw new ApiError(401, "Signed out.");
        return STATE;
      }),
      async () => "signed-out",
    );
    // Asked inside act, awaited outside it (its read only starts once act has rendered the new version).
    let reloading: Promise<AccountDeletionState | null> = Promise.resolve(null);
    await act(async () => {
      reloading = result.current.reload();
    });
    const found = await reloading;
    expect(found).toBeNull();
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("resolves to null when the account signs out (or the screen goes) while it reads", async () => {
    const answer = deferred<unknown>();
    let calls = 0;
    const api = apiAnswering(async () => {
      calls += 1;
      return calls === 1 ? STATE : answer.promise;
    });
    const { result, rerender, unmount } = await mountHook(api, async () => "signed-in");
    let first: Promise<AccountDeletionState | null> = Promise.resolve(null);
    await act(async () => {
      first = result.current.reload();
    });
    await act(async () => rerender({ user: null }));
    await expect(first).resolves.toBeNull();

    await act(async () => rerender({ user: "u" }));
    let second: Promise<AccountDeletionState | null> = Promise.resolve(null);
    await act(async () => {
      second = result.current.reload();
    });
    await act(async () => unmount());
    await expect(second).resolves.toBeNull();
  });

  it("resolves a superseded reload to null, and the newer one to what it found", async () => {
    const slow = deferred<unknown>();
    let calls = 0;
    const api = apiAnswering(async () => {
      calls += 1;
      return calls === 2 ? slow.promise : STATE;
    });
    const { result } = await mountHook(api, async () => "signed-in");
    let first: Promise<AccountDeletionState | null> = Promise.resolve(null);
    let second: Promise<AccountDeletionState | null> = Promise.resolve(null);
    await act(async () => {
      first = result.current.reload();
    });
    await act(async () => {
      second = result.current.reload();
    });
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(STATE);
  });
});
