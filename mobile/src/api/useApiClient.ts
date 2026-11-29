import { useMemo } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { appEnv, parseApiOrigin } from "~/config/env";
import { createApiClient, type ApiClient } from "./client";

/** The API client for the signed-in account (null when the build has no valid API origin). */
export function useApiClient(): ApiClient | null {
  const { getAccessToken } = useAuth();
  return useMemo(() => {
    const origin = parseApiOrigin(appEnv.apiOrigin);
    return origin ? createApiClient({ origin, getToken: getAccessToken }) : null;
  }, [getAccessToken]);
}
