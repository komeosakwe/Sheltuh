import Constants from "expo-constants";
import { useMemo } from "react";
import { Platform } from "react-native";
import { updateRequired } from "~/app-update/update-required";
import { useAuth } from "~/auth/AuthProvider";
import { appEnv, parseApiOrigin } from "~/config/env";
import { createApiClient, type ApiClient } from "./client";
import { appUserAgent } from "./user-agent";

/**
 * The API client (null when the build has no valid API origin): the signed-in account's token on requests that
 * send it, none on public ones (`auth: false`, the fan side's), and the app's own user-agent on every request.
 * An answer that this version is too old shows the update screen (src/app-update/).
 */
export function useApiClient(): ApiClient | null {
  const { getAccessToken } = useAuth();
  return useMemo(() => {
    const origin = parseApiOrigin(appEnv.apiOrigin);
    return origin
      ? createApiClient({ origin, getToken: getAccessToken, userAgent: appUserAgent(Constants.expoConfig?.version, Platform.OS), onHttpError: updateRequired.note })
      : null;
  }, [getAccessToken]);
}
