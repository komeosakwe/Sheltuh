import { render, screen, waitFor } from "@testing-library/react-native";
import { useEffect } from "react";
import { Text } from "react-native";
import { AuthProvider, useAuth } from "~/auth/AuthProvider";
import { deviceSessionStorage, keychainItem } from "~/auth/device-storage";
import { createAuthClient } from "~/auth/supabase";

// expo-secure-store's native module, as each test sets it: empty, as the web's is (no keychain), or a phone's.
jest.mock("expo-secure-store/build/ExpoSecureStore", () => ({ __esModule: true, default: {} }));
const mockKeychain = jest.requireMock<{ default: Record<string, unknown> }>("expo-secure-store/build/ExpoSecureStore").default;
// The web preview's file system, as expo-file-system ships it: no file or folder exists, and none can be written.
// (By path: expo-file-system's package exports don't expose its build files.)
jest.mock("../node_modules/expo-file-system/build/ExpoFileSystem", () =>
  jest.requireActual("../node_modules/expo-file-system/build/ExpoFileSystem.web"),
);

/** Every state the provider rendered, in order (as the sign-in screens read them). */
const seen: string[] = [];
function Probe() {
  const { state } = useAuth();
  const label = state.status === "signed-out" && state.cleanupFailed ? "signed-out:cleanup-failed" : state.status;
  useEffect(() => {
    seen.push(label);
  });
  return <Text>{label}</Text>;
}

describe("device storage", () => {
  beforeEach(() => {
    seen.length = 0;
    for (const name of Object.keys(mockKeychain)) delete mockKeychain[name];
    // expo-file-system says it isn't supported on web, once per file or folder.
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe("on the web preview (no keychain, no files)", () => {
    it("is what expo-secure-store ships for the web: no keychain at all", () => {
      expect(jest.requireActual("expo-secure-store/build/ExpoSecureStore.web").default).toEqual({});
    });

    it("wipes without failing: there's no keychain item or file to delete", async () => {
      await expect(keychainItem("sheltuh.test-key").remove()).resolves.toBeUndefined();
      await expect(deviceSessionStorage().wipe()).resolves.toBeUndefined();
    });

    it("launches with no session (Supabase's INITIAL_SESSION with none) plainly signed out, never a failed cleanup", async () => {
      const real = deviceSessionStorage();
      const storage = { ...real, wipe: jest.fn(() => real.wipe()) };
      const client = createAuthClient("https://project.supabase.example", "sb_publishable_test", storage);
      await render(
        <AuthProvider backend={{ client, storage }}>
          <Probe />
        </AuthProvider>,
      );
      // The launch reads the session again (none) and wipes what an earlier sign-out may have left: it worked.
      await waitFor(() => expect(storage.wipe).toHaveBeenCalledTimes(1));
      await expect(storage.wipe.mock.results[0]?.value).resolves.toBeUndefined();
      await waitFor(() => expect(screen.getByText("signed-out")).toBeTruthy());
      expect(seen).not.toContain("signed-out:cleanup-failed");
    });
  });

  describe("on a phone (a keychain)", () => {
    it("deletes the keychain item, and a delete that fails is a failed wipe (Restart the app)", async () => {
      const deleteValue = jest.fn(async () => undefined);
      Object.assign(mockKeychain, { getValueWithKeyAsync: jest.fn(async () => null), deleteValueWithKeyAsync: deleteValue });
      await keychainItem("sheltuh.test-key").remove();
      expect(deleteValue).toHaveBeenCalledWith("sheltuh.test-key", expect.anything());

      deleteValue.mockRejectedValueOnce(new Error("keychain locked"));
      await expect(keychainItem("sheltuh.test-key").remove()).rejects.toThrow("keychain locked");
      deleteValue.mockRejectedValueOnce(new Error("keychain locked"));
      await expect(deviceSessionStorage().wipe()).rejects.toThrow("keychain locked");
    });
  });
});
