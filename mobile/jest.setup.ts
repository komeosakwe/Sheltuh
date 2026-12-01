// Tests read the public env as a dev build would; no test talks to a real server.
process.env.EXPO_PUBLIC_API_ORIGIN ??= "https://sheltuh.example";
process.env.EXPO_PUBLIC_SUPABASE_URL ??= "https://project.supabase.example";
process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";

// NetInfo's own Jest mock (online, reachable): its native module isn't in Jest. Tests that need it offline mock it.
jest.mock("@react-native-community/netinfo", () => jest.requireActual("@react-native-community/netinfo/jest/netinfo-mock.js"));
