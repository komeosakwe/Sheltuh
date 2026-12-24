import type { AccountCheck, AuthContextValue, AuthState, Reauthentication } from "~/auth/AuthProvider";

/** A re-authentication of `userId` whose throwaway session hands out `token` (end is a mock). */
export function fakeReauth(token = "reauth-token", extra: Partial<Omit<Reauthentication, "end">> = {}): Reauthentication & { end: jest.Mock } {
  return {
    userId: "u",
    getAccessToken: jest.fn(async () => token),
    end: jest.fn(async () => undefined),
    checkAccount: jest.fn(async (): Promise<AccountCheck> => "exists"),
    ...extra,
  };
}

/** An AuthContext value whose every action is a Jest mock (override what a test needs). */
export function fakeAuth(state: AuthState, overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    state,
    signIn: jest.fn(async () => undefined),
    signInWithProvider: jest.fn(async () => "signed-in" as const),
    signUp: jest.fn(async () => undefined),
    confirmSignUp: jest.fn(async () => undefined),
    resendSignUpCode: jest.fn(async () => undefined),
    requestPasswordReset: jest.fn(async () => undefined),
    confirmPasswordReset: jest.fn(async () => undefined),
    endPasswordReset: jest.fn(async () => undefined),
    signOut: jest.fn(async () => undefined),
    recheckSession: jest.fn(async () => "signed-in" as const),
    retrySession: jest.fn(async () => undefined),
    getAccessToken: jest.fn(async () => "token"),
    reauthenticate: jest.fn(async () => fakeReauth()),
    reauthenticateWithProvider: jest.fn(async () => fakeReauth()),
    checkAccount: jest.fn(async (): Promise<AccountCheck> => "exists"),
    ...overrides,
  };
}
