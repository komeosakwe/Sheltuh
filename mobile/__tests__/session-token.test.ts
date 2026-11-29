import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import { createAccessTokenReader, SignedOutError } from "~/auth/session-token";

const withSession = { data: { session: { access_token: "access" } }, error: null };

describe("reading the access token", () => {
  it("reads the current session's token, sharing one read between callers at once", async () => {
    const getSession = jest.fn(async () => withSession);
    const read = createAccessTokenReader(getSession);
    await expect(Promise.all([read(), read()])).resolves.toEqual(["access", "access"]);
    expect(getSession).toHaveBeenCalledTimes(1);
    await read();
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("is offline, not signed out, when the refresh couldn't reach Supabase", async () => {
    const read = createAccessTokenReader(async () => ({ data: { session: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) }));
    const error = await read().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, message: OFFLINE_MESSAGE });
    expect(error).not.toBeInstanceOf(SignedOutError);
  });

  it("is offline when reading the session throws", async () => {
    const read = createAccessTokenReader(() => Promise.reject(new Error("keychain unavailable")));
    await expect(read()).rejects.toMatchObject({ name: "ApiError", status: 0 });
  });

  it("is signed out only with no session and no retryable failure", async () => {
    await expect(createAccessTokenReader(async () => ({ data: { session: null }, error: null }))()).rejects.toBeInstanceOf(SignedOutError);
    const refused = createAccessTokenReader(async () => ({
      data: { session: null },
      error: new AuthApiError("Invalid Refresh Token: Refresh Token Not Found", 400, "refresh_token_not_found"),
    }));
    await expect(refused()).rejects.toBeInstanceOf(SignedOutError);
  });
});
