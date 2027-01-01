import { readFileSync } from "node:fs";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import appConfig, {
  APP_ID,
  assertReleaseEnv,
  CAMERA_PERMISSION,
  LOCATION_PERMISSION,
  DEV_APP_ID,
  INTENT_FILTERS,
  PHOTOS_PERMISSION,
  PRIVACY_MANIFEST,
  PRODUCTION_API_ORIGIN,
  SECRET_PATTERNS,
  signInPlugins,
  stripePlugin,
} from "../app.config";
import { eventAlbumEnabled, eventChatEnabled, metaAppId } from "~/config/env";
import SECRET_PATTERN_LIST from "../scripts/secret-patterns.json";

const PUBLIC = {
  EXPO_PUBLIC_API_ORIGIN: PRODUCTION_API_ORIGIN,
  EXPO_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abc",
  GOOGLE_MAPS_ANDROID_API_KEY: ["AI", "za", "Sy0123456789abcdefghijklmnopqrstuvw"].join(""),
};

/** A JWT's shape, built here so no key-like literal sits in the source. */
const jwt = (payload: object) =>
  ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", Buffer.from(JSON.stringify(payload)).toString("base64url"), "c2lnbmF0dXJl"].join(".");

/** Every key-like value is put together at run time, so none sits in this file as a literal. */
const join = (...parts: string[]) => parts.join("");

/** One value shaped like each shared pattern's key. */
const SAMPLES: Record<string, string> = {
  "Supabase secret key": join("sb_", "secret_", "Abc123"),
  "Stripe secret key": join("sk_", "live_", "Abc123"),
  "Stripe restricted key": join("rk_", "test_", "Abc123"),
  "Stripe webhook secret": join("wh", "sec_", "Abc123"),
  "Mapbox secret token": join("sk", ".eyJ1IjoiYSJ9", ".Abc123"),
  "PEM block (a private key or certificate)": join("-----", "BEGIN PRIVATE KEY", "-----"),
  "URL with a password": join("postgres", "://admin:", "hunter2@db.example:5432/app"),
  "Google API key": join("AI", "za", "Sy0123456789abcdefghijklmnopqrstuvw"),
  "Google OAuth client secret": join("GOC", "SPX-", "Abc123def"),
  "EC private key's base64 body (an Apple .p8 key without its PEM lines)": join("MIGTAgEAMBMG", "ByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg"),
  "Base64-encoded PEM block": join("LS0tLS1CRUdJ", "TiBQUklWQVRFIEtFWS0tLS0t"),
};

/** A Google API key's shape, for the Android map: a production build needs one. */
const MAPS_KEY = join("AI", "za", "Sy0123456789abcdefghijklmnopqrstuvw");

const SET_NAMES = ["EAS_BUILD_PROFILE", "APP_PROFILE", "EXPO_PUBLIC_API_ORIGIN", "GOOGLE_MAPS_ANDROID_API_KEY"] as const;

/** The config with the build's profile set as EAS (or eas.json's APP_PROFILE) would set it, on the production API. */
function configFor(profile: Partial<Record<"EAS_BUILD_PROFILE" | "APP_PROFILE", string>>, mapsKey: string | undefined = MAPS_KEY): ExpoConfig {
  const saved = SET_NAMES.map((name) => [name, process.env[name]] as const);
  const env: Partial<Record<(typeof SET_NAMES)[number], string>> = { ...profile, EXPO_PUBLIC_API_ORIGIN: PRODUCTION_API_ORIGIN, GOOGLE_MAPS_ANDROID_API_KEY: mapsKey };
  try {
    for (const name of SET_NAMES) {
      if (env[name] === undefined) delete process.env[name];
      else process.env[name] = env[name];
    }
    return appConfig({ config: {} } as ConfigContext);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe("app.config.ts", () => {
  it("is Sheltüh, au.com.sheltuh.app, portrait, phone only, no backups, and declares the camera but never the microphone", () => {
    const config = configFor({});
    expect(config).toMatchObject({
      name: "Sheltüh",
      slug: "sheltuh",
      scheme: "au.com.sheltuh.app",
      orientation: "portrait",
      ios: { bundleIdentifier: "au.com.sheltuh.app", supportsTablet: false, config: { usesNonExemptEncryption: false } },
      android: { package: "au.com.sheltuh.app", allowBackup: false },
    });
    // The keyboard is reported to the app, which moves the focused field clear (never "pan", sliding the screen).
    expect(config.android?.softwareKeyboardLayoutMode).toBe("resize");
    expect(config.android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        "android.permission.RECORD_AUDIO",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
        "android.permission.SYSTEM_ALERT_WINDOW",
        "android.permission.ACCESS_WIFI_STATE",
      ]),
    );
    expect(config.plugins).toContainEqual(["expo-router", { sitemap: false }]);
    // No exp+sheltuh:// scheme from the development client.
    expect(config.plugins).toContainEqual(["expo-dev-client", { addGeneratedScheme: false }]);
    expect(config.plugins).toContainEqual([
      "expo-camera",
      { cameraPermission: CAMERA_PERMISSION, microphonePermission: false, recordAudioAndroid: false },
    ]);
    // The photo picker must never switch the door's camera off (`false` blocks it on both platforms), nor add a microphone.
    expect(config.plugins).toContainEqual([
      "expo-image-picker",
      { photosPermission: PHOTOS_PERMISSION, cameraPermission: CAMERA_PERMISSION, microphonePermission: false },
    ]);
    expect(config.android?.blockedPermissions).toEqual(expect.arrayContaining(["android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE"]));
    expect(config.android?.blockedPermissions).not.toContain("android.permission.CAMERA");
    expect(CAMERA_PERMISSION).toBe("Sheltüh uses the camera to scan ticket QR codes at your event’s door.");
  });

  it("asks for the location only While Using (the map's locate-me button), never in the background", () => {
    const config = configFor({});
    expect(config.plugins).toContainEqual([
      "expo-location",
      {
        locationWhenInUsePermission: LOCATION_PERMISSION,
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ]);
    expect(config.android?.blockedPermissions).toContain("android.permission.ACCESS_BACKGROUND_LOCATION");
    expect(LOCATION_PERMISSION).toBe("Sheltüh shows where you are on the map and finds events near you. It stays on your phone.");
  });

  it.each([[{}], [{ APP_PROFILE: "development" }]])("never declares the advertising ID on Android (%j)", (profile) => {
    // A Google Play services library can merge it into the manifest; the app shows no ads and never reads it.
    expect(configFor(profile).android?.blockedPermissions).toContain("com.google.android.gms.permission.AD_ID");
  });

  it.each([
    [{}],
    [{ APP_PROFILE: "preview" }],
    [{ APP_PROFILE: "production" }],
    [{ EAS_BUILD_PROFILE: "production", APP_PROFILE: "production" }],
  ])("keeps the store app's identity outside a development build (%j)", (profile) => {
    const config = configFor(profile);
    expect(APP_ID).toBe("au.com.sheltuh.app");
    expect(config).toMatchObject({ name: "Sheltüh", scheme: APP_ID, ios: { bundleIdentifier: APP_ID }, android: { package: APP_ID } });
  });

  it.each([[{ APP_PROFILE: "development" }], [{ EAS_BUILD_PROFILE: "development" }], [{ EAS_BUILD_PROFILE: "development", APP_PROFILE: "development" }]])(
    "gives a development build its own identity, so it never shares the store app's keychain, session or Offline door (%j)",
    (profile) => {
      const config = configFor(profile);
      expect(DEV_APP_ID).toBe("au.com.sheltuh.app.dev");
      expect(config).toMatchObject({
        name: "Sheltüh Dev",
        slug: "sheltuh",
        scheme: DEV_APP_ID,
        ios: { bundleIdentifier: DEV_APP_ID },
        android: { package: DEV_APP_ID },
      });
    },
  );

  describe("app links (docs/architecture.md, \"App links\")", () => {
    const EVENTS = { scheme: "https", host: "sheltuh.com.au", pathPrefix: "/events/" };
    const ORGANISERS = { scheme: "https", host: "sheltuh.com.au", pathPattern: "/organisers/........-....-....-....-............" };

    /** Android's matching of one data entry against a path (pathPattern: `.` is any character, the whole path). */
    function matches(entry: { pathPrefix?: string; pathPattern?: string }, rawPath: string): boolean {
      // Android matches the decoded path (Uri.getPath()).
      const path = decodeURIComponent(rawPath);
      if (entry.pathPrefix !== undefined) return path.startsWith(entry.pathPrefix);
      if (entry.pathPattern !== undefined) return new RegExp(`^${entry.pathPattern}$`).test(path);
      return true;
    }
    const opensApp = (path: string) => INTENT_FILTERS.some((filter) => filter.data.some((entry) => matches(entry, path)));

    it.each([[{}], [{ APP_PROFILE: "preview" }], [{ EAS_BUILD_PROFILE: "preview" }], [{ APP_PROFILE: "production" }], [{ EAS_BUILD_PROFILE: "production" }]])(
      "a store or preview build claims sheltuh.com.au's event and organiser links, exactly (%j)",
      (profile) => {
        const config = configFor(profile);
        expect(config.ios?.associatedDomains).toEqual(["applinks:sheltuh.com.au"]);
        expect(config.android?.intentFilters).toEqual([
          { action: "VIEW", autoVerify: true, data: [EVENTS, ORGANISERS], category: ["BROWSABLE", "DEFAULT"] },
        ]);
      },
    );

    it.each([[{ APP_PROFILE: "development" }], [{ EAS_BUILD_PROFILE: "development" }]])("a development build claims no links (%j)", (profile) => {
      const config = configFor(profile);
      expect(config.ios?.associatedDomains).toBeUndefined();
      expect(config.android?.intentFilters).toBeUndefined();
      expect(config.ios).not.toHaveProperty("associatedDomains");
      expect(config.android).not.toHaveProperty("intentFilters");
    });

    it("never takes every /organisers/ path, only a UUID-shaped one, and only https on sheltuh.com.au", () => {
      const data = INTENT_FILTERS.flatMap((filter) => filter.data);
      for (const entry of data) {
        expect(entry).toMatchObject({ scheme: "https", host: "sheltuh.com.au" });
        if ("pathPrefix" in entry) expect(entry.pathPrefix).not.toMatch(/^\/organisers/);
      }
      expect(INTENT_FILTERS.every((filter) => filter.autoVerify === true)).toBe(true);
      expect(ORGANISERS.pathPattern.slice("/organisers/".length).split("-").map((part) => part.length)).toEqual([8, 4, 4, 4, 12]);
    });

    it.each([
      "/events/rooftop-jazz",
      "/events/rooftop-jazz/seats",
      "/events/rooftop-jazz/calendar.ics",
      "/organisers/0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b",
      // Android decodes before matching.
      "/%65vents/x",
      "/organisers/%6Aoin/abc-abcd-abcd-abcd-abcdefghijkl",
    ])("opens the app for %s (the native intent decides what it shows)", (path) => {
      expect(opensApp(path)).toBe(true);
    });

    it.each([
      "/",
      "/auth/callback",
      "/checkout/pay",
      "/checkout/success",
      "/tickets/accept",
      "/invite",
      "/organisers",
      "/organisers/join",
      "/organisers/apply",
      "/organisers/submit",
      "/organisers/0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b/events",
      "/waitlist/abc",
      "/following/unsubscribe",
      "/holder-messages/stop",
      "/account",
      "/admin",
      "/dashboard",
      "/door",
      "/door/0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b",
      "/sign-in",
      "/reset-password",
      "/api/events",
      "/events",
    ])("leaves %s on the web", (path) => {
      expect(opensApp(path)).toBe(false);
    });
  });

  describe("the Android map's Google Maps key", () => {
    const without = { ...PUBLIC, GOOGLE_MAPS_ANDROID_API_KEY: undefined };

    it("goes in the Android config from the build's env, and there's none without it", () => {
      expect(configFor({}).android?.config).toEqual({ googleMaps: { apiKey: MAPS_KEY } });
      expect(configFor({ APP_PROFILE: "production" }).android?.config).toEqual({ googleMaps: { apiKey: MAPS_KEY } });
      expect(configFor({}, " ").android?.config).toBeUndefined();
    });

    it("is needed by a production build, and says which value and where to read about it", () => {
      for (const profile of [{ APP_PROFILE: "production" }, { EAS_BUILD_PROFILE: "production" }, { APP_PROFILE: "production", EAS_BUILD_PLATFORM: "android" }]) {
        expect(() => assertReleaseEnv({ ...without, ...profile })).toThrow(/GOOGLE_MAPS_ANDROID_API_KEY isn’t set.*mobile\/README\.md/);
      }
      // Apple Maps needs none.
      expect(() => assertReleaseEnv({ ...without, APP_PROFILE: "production", EAS_BUILD_PLATFORM: "ios" })).not.toThrow();
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }]) expect(() => assertReleaseEnv({ ...without, ...profile })).not.toThrow();
    });

    it("must look like a Google key in every profile, and a wrong one is never repeated in the message", () => {
      for (const profile of [{}, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }]) {
        let message = "";
        try {
          assertReleaseEnv({ ...PUBLIC, ...profile, GOOGLE_MAPS_ANDROID_API_KEY: "not-a-key" });
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toMatch(/GOOGLE_MAPS_ANDROID_API_KEY isn’t a Google API key/);
        expect(message).not.toContain("not-a-key");
      }
    });

    it("can't be given as an EXPO_PUBLIC_ value, which the JavaScript would carry", () => {
      expect(() => assertReleaseEnv({ ...PUBLIC, EXPO_PUBLIC_GOOGLE_MAPS_KEY: MAPS_KEY })).toThrow(/Google API key/);
    });
  });

  it("is version 1.0.0", () => {
    expect(configFor({}).version).toBe("1.0.0");
  });

  it("refuses a build that's both production and development", () => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "development", APP_PROFILE: "production" })).toThrow(/disagree/);
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", APP_PROFILE: "development" })).toThrow(/disagree/);
  });

  it("has Apple's privacy manifest: no tracking, the required-reason APIs, and what it collects for the app only", () => {
    const manifest = configFor({}).ios?.privacyManifests;
    expect(manifest).toBe(PRIVACY_MANIFEST);
    expect(manifest).toEqual({
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp", NSPrivacyAccessedAPITypeReasons: ["C617.1"] },
        { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["CA92.1"] },
        { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategorySystemBootTime", NSPrivacyAccessedAPITypeReasons: ["35F9.1"] },
      ],
      // Name and PurchaseHistory: the app checkout's buyer name and the orders it makes (Me → Tickets).
      NSPrivacyCollectedDataTypes: ["EmailAddress", "UserID", "OtherUserContent", "PhotosorVideos", "OtherUsageData", "Name", "PurchaseHistory"].map((type) => ({
        NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
      })),
    });
  });

  it("lets a production build use only the production API", () => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production" })).not.toThrow();
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_API_ORIGIN: "https://preview.sheltuh.com.au" })).toThrow(
      /production build must use EXPO_PUBLIC_API_ORIGIN=https:\/\/sheltuh\.com\.au/,
    );
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_API_ORIGIN: undefined })).toThrow();
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_SUPABASE_URL: "http://project.supabase.co" })).toThrow(/https/);
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_SUPABASE_URL: "not a url" })).toThrow(/https/);
    // APP_PROFILE (eas.json's env) makes it production too, whatever EAS_BUILD_PROFILE says.
    expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", EXPO_PUBLIC_API_ORIGIN: "https://preview.sheltuh.com.au" })).toThrow(
      /production build must use/,
    );
    expect(() =>
      assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "preview", APP_PROFILE: "production", EXPO_PUBLIC_SUPABASE_URL: "http://project.supabase.co" }),
    ).toThrow(/https/);
    expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production" })).not.toThrow();
    // Development and preview may point at a dev server (the app itself allows http only in a development build).
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "preview", EXPO_PUBLIC_API_ORIGIN: "http://192.168.1.20:3000" })).not.toThrow();
    expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "development", EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" })).not.toThrow();
    expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" })).toThrow(/https origin only/);
  });

  describe.each(["EXPO_PUBLIC_API_ORIGIN", "EXPO_PUBLIC_SUPABASE_URL"])("%s, in every profile", (name) => {
    const profiles = [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }];

    it.each([
      ["missing", undefined],
      ["not a URL", "not a url"],
      ["with a user and password", join("postgres", "://user:", "pw@db.example:5432")],
      ["with a user", "https://user@project.example"],
      ["with a path", "https://project.example/rest/v1"],
      ["with a query", "https://project.example/?key=abc"],
      ["with a fragment", "https://project.example/#abc"],
      ["another scheme", "ftp://project.example"],
      ["http to a public host", "http://project.example"],
    ])("must be a bare origin, not %s", (_case, value) => {
      for (const profile of profiles) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, [name]: value })).toThrow(new RegExp(name));
      }
    });

    it("may be https with a port, or (outside production) http to this computer or the local network", () => {
      // (Production's API origin is checked again, as exactly https://sheltuh.com.au.)
      for (const profile of profiles.filter((profile) => !Object.values(profile).includes("production"))) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, [name]: "https://project.example:8443" })).not.toThrow();
      }
      for (const lan of ["http://localhost:3000", "http://127.0.0.1:54321", "http://10.0.0.5", "http://192.168.1.20:3000", "http://172.16.0.1"]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "development", [name]: lan })).not.toThrow();
        expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "preview", [name]: lan })).not.toThrow();
        expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", [name]: lan })).toThrow(new RegExp(name));
      }
    });
  });

  it("needs the publishable key in every profile, and never a JWT", () => {
    for (const profile of [undefined, "development", "preview", "production"]) {
      expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" })).toThrow(/isn’t set/);
      expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public-anon-key" })).toThrow(/sb_publishable_/);
      expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: jwt({ role: "service_role" }) })).toThrow(/JWT/);
    }
    expect(() => assertReleaseEnv({ ...PUBLIC, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: " sb_publishable_abc " })).not.toThrow();
  });

  it.each(["sb_secret_abc", "sk_live_abc", "sk_test_abc", "sk_other", "rk_live_abc", "whsec_abc"])("refuses %s in any public value, whatever the profile", (secret) => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret })).toThrow(/server-only secret/);
  });

  it.each([
    ["a server-only key", "sb_secret_abc"],
    ["a Stripe key", " sk_live_abc "],
    ["a JWT", jwt({ role: "service_role" })],
  ])("refuses %s in any EXPO_PUBLIC_ value, not only the three it uses, and so a production build", (_kind, secret) => {
    for (const name of ["EXPO_PUBLIC_API_ORIGIN", "EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SOMETHING_ELSE"]) {
      for (const profile of [{ EAS_BUILD_PROFILE: "production" }, { APP_PROFILE: "production" }, {}]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, [name]: secret })).toThrow(new RegExp(`${name} .*server-only secret`));
      }
    }
    // A server-side variable isn't the app's: it never reaches the bundle.
    expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", SUPABASE_SECRET_KEY: secret })).not.toThrow();
  });

  it("doesn't take a dotted host or version for a JWT", () => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EXPO_PUBLIC_HOST: "sheltuh.com.au", EXPO_PUBLIC_VERSION: "1.2.3" })).not.toThrow();
  });

  it("checks for the same key shapes as the bundle scan (scripts/secret-patterns.json), each with a sample", () => {
    expect(SECRET_PATTERNS.map(({ name, pattern }) => [name, pattern.source])).toEqual(
      SECRET_PATTERN_LIST.map(({ name, pattern }) => [name, new RegExp(pattern).source]),
    );
    expect(Object.keys(SAMPLES).sort()).toEqual(SECRET_PATTERN_LIST.map(({ name }) => name).sort());
  });

  it.each(Object.entries(SAMPLES))("refuses a %s anywhere in any EXPO_PUBLIC_ value, whatever the profile", (kind, sample) => {
    for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }]) {
      for (const value of [sample, `"${sample}"`, `https://project.example/?key=${sample}`, `note: ${sample} here`]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_SOMETHING_ELSE: value })).toThrow(
          new RegExp(`EXPO_PUBLIC_SOMETHING_ELSE holds a ${kind.replace(/[()]/g, "\\$&")}, a server-only secret`),
        );
      }
    }
  });

  it.each([
    ["a quoted JWT", `"${jwt({ role: "service_role" })}"`],
    ["a JWT in a query", `https://project.example/?apikey=${jwt({ role: "anon" })}`],
    ["a Stripe key after a query", join("https://project.example/?key=", "sk_", "other")],
  ])("refuses %s in an EXPO_PUBLIC_ value", (_case, value) => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EXPO_PUBLIC_SOMETHING_ELSE: value })).toThrow(/server-only secret/);
  });

  it.each([
    ["a zero-width space before a Stripe key", join("\u200B", "sk_", "live_abc")],
    ["a zero-width space in an origin", "https://sheltuh\u200B.com.au"],
    ["a look-alike letter", "https://sh\u0435ltuh.com.au"],
    ["a non-breaking space", "sb_publishable_abc\u00A0"],
    ["a newline", "sb_publishable_abc\n"],
  ])("refuses %s (anything outside printable ASCII)", (_case, value) => {
    for (const name of ["EXPO_PUBLIC_API_ORIGIN", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "EXPO_PUBLIC_SOMETHING_ELSE"]) {
      expect(() => assertReleaseEnv({ ...PUBLIC, [name]: value })).toThrow(new RegExp(`${name} has a character that isn’t printable ASCII`));
    }
  });

  it("still passes public values: a publishable key, a Mapbox public token, plain words with underscores", () => {
    expect(() =>
      assertReleaseEnv({
        ...PUBLIC,
        APP_PROFILE: "production",
        EXPO_PUBLIC_MAPBOX_TOKEN: join("pk", ".eyJ1IjoiYSJ9", ".Abc123"),
        EXPO_PUBLIC_FLAGS: "task_list,desk_view",
        EXPO_PUBLIC_NOTE: "Door app (A3) for https://sheltuh.com.au",
      }),
    ).not.toThrow();
  });

  describe("native Google and Apple sign-in", () => {
    const WEB_ID = "123456789012-webclient0abc.apps.googleusercontent.com";
    const IOS_ID = "123456789012-iosclient0def.apps.googleusercontent.com";
    const SOCIAL = { EXPO_PUBLIC_AUTH_PROVIDERS: "google,apple", EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: WEB_ID, EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: IOS_ID };

    it("always has Apple's plugin (the Sign in with Apple entitlement), and no Google plugin without the iOS client ID", () => {
      expect(configFor({}).plugins).toContain("expo-apple-authentication");
      expect(signInPlugins({})).toEqual(["expo-apple-authentication"]);
      expect(signInPlugins({ EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: WEB_ID })).toEqual(["expo-apple-authentication"]);
    });

    it("adds Google's plugin with the reversed iOS client ID as its URL scheme when the ID is set", () => {
      expect(signInPlugins({ EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: IOS_ID })).toEqual([
        "expo-apple-authentication",
        ["@react-native-google-signin/google-signin", { iosUrlScheme: "com.googleusercontent.apps.123456789012-iosclient0def" }],
      ]);
      const saved = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
      process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID = IOS_ID;
      try {
        expect(configFor({}).plugins).toContainEqual([
          "@react-native-google-signin/google-signin",
          { iosUrlScheme: "com.googleusercontent.apps.123456789012-iosclient0def" },
        ]);
      } finally {
        if (saved === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
        else process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID = saved;
      }
    });

    it("builds with both providers in every profile, and with the flag unset", () => {
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, ...SOCIAL })).not.toThrow();
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile })).not.toThrow();
      }
    });

    it.each([
      ["an unknown provider", { EXPO_PUBLIC_AUTH_PROVIDERS: "google,apple,github" }, /EXPO_PUBLIC_AUTH_PROVIDERS lists github/],
      ["google without the web client ID", { EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "" }, /EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID must be set/],
      ["google without the iOS client ID", { EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: undefined }, /EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must be set/],
      ["a malformed client ID", { EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: "com.googleusercontent.apps.123-abc" }, /must be a Google OAuth client ID/],
    ])("refuses %s in every profile", (_case, change, problem) => {
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, ...SOCIAL, ...change })).toThrow(problem);
      }
    });

    it("refuses a production build that offers Google without Apple (App Store guideline 4.8)", () => {
      const googleOnly = { ...SOCIAL, EXPO_PUBLIC_AUTH_PROVIDERS: "google" };
      expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", ...googleOnly })).toThrow(/must offer Apple too/);
      expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", ...googleOnly })).toThrow(/must offer Apple too/);
      expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "preview", ...googleOnly })).not.toThrow();
    });

    it("declares the name in Apple's privacy manifest when Google is offered (Google's token carries it)", () => {
      const name = {
        NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeName",
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
      };
      // Every build declares it now (the checkout's buyer name), once only.
      expect(PRIVACY_MANIFEST.NSPrivacyCollectedDataTypes.filter((type) => type.NSPrivacyCollectedDataType === name.NSPrivacyCollectedDataType)).toEqual([name]);

      // The config itself, built with the three social values set.
      const saved = Object.entries(SOCIAL).map(([key]) => [key, process.env[key]] as const);
      Object.assign(process.env, SOCIAL);
      try {
        expect(configFor({}).ios?.privacyManifests?.NSPrivacyCollectedDataTypes).toContainEqual(name);
      } finally {
        for (const [key, value] of saved) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    describe("a development build never uses production's Google project", () => {
      const PROD_WEB_ID = "999999999999-prodweb0abc.apps.googleusercontent.com";
      const PROD_IOS_ID = "999999999999-prodios0def.apps.googleusercontent.com";

      it("refuses a development build with production's client IDs, or any client from its project", () => {
        const guarded = { ...PUBLIC, APP_PROFILE: "development", GOOGLE_PRODUCTION_WEB_CLIENT_ID: PROD_WEB_ID };
        expect(() => assertReleaseEnv({ ...guarded, ...SOCIAL, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: PROD_WEB_ID })).toThrow(
          /EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is from production's Google project/,
        );
        expect(() => assertReleaseEnv({ ...guarded, ...SOCIAL, EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: PROD_IOS_ID })).toThrow(
          /EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID is from production's Google project/,
        );
        expect(() => assertReleaseEnv({ ...guarded, EAS_BUILD_PROFILE: "development", APP_PROFILE: undefined, ...SOCIAL, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: PROD_WEB_ID })).toThrow(
          /production's Google project/,
        );
        // The test project's own clients build.
        expect(() => assertReleaseEnv({ ...guarded, ...SOCIAL })).not.toThrow();
      });

      it("leaves preview and production builds, and a development build without the value, alone", () => {
        const prodClients = { ...SOCIAL, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: PROD_WEB_ID, EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: PROD_IOS_ID };
        for (const profile of ["preview", "production"]) {
          expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: profile, GOOGLE_PRODUCTION_WEB_CLIENT_ID: PROD_WEB_ID, ...prodClients })).not.toThrow();
        }
        expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "development", ...prodClients })).not.toThrow();
      });

      it("refuses a production web client ID that isn't one (a typo would turn the check off)", () => {
        expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "development", GOOGLE_PRODUCTION_WEB_CLIENT_ID: "prod-web-id" })).toThrow(
          /GOOGLE_PRODUCTION_WEB_CLIENT_ID must be a Google OAuth client ID/,
        );
      });
    });

    it("refuses Google's web client secret in a public value", () => {
      expect(() => assertReleaseEnv({ ...PUBLIC, ...SOCIAL, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: join("GOC", "SPX-", "Abc123def") })).toThrow(
        /EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID holds a Google OAuth client secret, a server-only secret/,
      );
    });
  });

  describe("Share to story straight into Instagram", () => {
    it("iOS may ask whether Instagram's story composer is there, and nothing else; Android the same, in the module's manifest", () => {
      expect(configFor({}).ios?.infoPlist).toEqual({ LSApplicationQueriesSchemes: ["instagram-stories"] });
      const manifest = readFileSync(path.join(__dirname, "../modules/instagram-stories/android/src/main/AndroidManifest.xml"), "utf8");
      expect(manifest.match(/<(?:package|action) android:name="[^"]+"/g)).toEqual(['<package android:name="com.instagram.android"']);
      expect(manifest).not.toMatch(/uses-permission|QUERY_ALL_PACKAGES/);
    });

    it("takes a Meta app ID, or none; anything else (its secret, say) stops the build", () => {
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "production" }]) {
        for (const good of [undefined, "", " 123456789012345 "]) expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_META_APP_ID: good })).not.toThrow();
        for (const bad of ["fb123456789012345", "12345", "0123456789abcdef0123456789abcdef"]) {
          expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_META_APP_ID: bad })).toThrow(/EXPO_PUBLIC_META_APP_ID must be a Meta app ID/);
        }
      }
      expect(metaAppId(" 123456789012345 ")).toBe("123456789012345");
      expect(metaAppId("nope")).toBeNull();
    });
  });

  describe("event chat's switch", () => {
    it("takes 1, 0 or nothing; anything else stops the build", () => {
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "production" }]) {
        for (const good of [undefined, "", "0", "1", " 1 "]) expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_EVENT_CHAT: good })).not.toThrow();
        for (const bad of ["true", "on", "yes", "2"]) {
          expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_EVENT_CHAT: bad })).toThrow(/EXPO_PUBLIC_EVENT_CHAT must be 1/);
        }
      }
    });

    it("is on only for 1", () => {
      const before = process.env.EXPO_PUBLIC_EVENT_CHAT;
      try {
        for (const [value, on] of [[undefined, false], ["", false], ["0", false], ["1", true], ["true", false]] as const) {
          if (value === undefined) delete process.env.EXPO_PUBLIC_EVENT_CHAT;
          else process.env.EXPO_PUBLIC_EVENT_CHAT = value;
          expect(eventChatEnabled()).toBe(on);
        }
      } finally {
        if (before === undefined) delete process.env.EXPO_PUBLIC_EVENT_CHAT;
        else process.env.EXPO_PUBLIC_EVENT_CHAT = before;
      }
    });
  });

  describe("the event album's switch", () => {
    it("takes 1, 0 or nothing; anything else stops the build", () => {
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "production" }]) {
        for (const good of [undefined, "", "0", "1", " 1 "]) expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_EVENT_ALBUM: good })).not.toThrow();
        for (const bad of ["true", "on", "yes", "2"]) {
          expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_EVENT_ALBUM: bad })).toThrow(/EXPO_PUBLIC_EVENT_ALBUM must be 1/);
        }
      }
    });

    it("is on only for 1, and only with event chat on", () => {
      const before = { chat: process.env.EXPO_PUBLIC_EVENT_CHAT, album: process.env.EXPO_PUBLIC_EVENT_ALBUM };
      const set = (name: "EXPO_PUBLIC_EVENT_CHAT" | "EXPO_PUBLIC_EVENT_ALBUM", value: string | undefined) => {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      };
      try {
        for (const [chat, album, on] of [
          ["1", undefined, false],
          ["1", "", false],
          ["1", "0", false],
          ["1", "1", true],
          ["1", "true", false],
          [undefined, "1", false],
          ["0", "1", false],
        ] as const) {
          set("EXPO_PUBLIC_EVENT_CHAT", chat);
          set("EXPO_PUBLIC_EVENT_ALBUM", album);
          expect(eventAlbumEnabled()).toBe(on);
        }
      } finally {
        set("EXPO_PUBLIC_EVENT_CHAT", before.chat);
        set("EXPO_PUBLIC_EVENT_ALBUM", before.album);
      }
    });
  });

  describe("Stripe in the app checkout (card fields, Apple Pay, Google Pay)", () => {
    const MERCHANT = "merchant.au.com.sheltuh";

    it("always has Stripe's plugin with Google Pay, CocoaPods for its iOS SDK, and no Apple Pay without a merchant ID", () => {
      expect(stripePlugin({})).toEqual(["@stripe/stripe-react-native", { enableGooglePay: true, disableSPM: true }]);
      expect(stripePlugin({ EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID: "" })).toEqual(["@stripe/stripe-react-native", { enableGooglePay: true, disableSPM: true }]);
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }]) {
        expect(configFor(profile).plugins).toContainEqual(["@stripe/stripe-react-native", { enableGooglePay: true, disableSPM: true }]);
      }
    });

    it("passes the merchant ID (trimmed) when it's set, which adds the Apple Pay entitlement", () => {
      expect(stripePlugin({ EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID: ` ${MERCHANT} ` })).toEqual([
        "@stripe/stripe-react-native",
        { merchantIdentifier: MERCHANT, enableGooglePay: true, disableSPM: true },
      ]);
      const saved = process.env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID;
      process.env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID = MERCHANT;
      try {
        expect(configFor({ APP_PROFILE: "production" }).plugins).toContainEqual([
          "@stripe/stripe-react-native",
          { merchantIdentifier: MERCHANT, enableGooglePay: true, disableSPM: true },
        ]);
      } finally {
        if (saved === undefined) delete process.env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID;
        else process.env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID = saved;
      }
    });

    it.each(["au.com.sheltuh", "merchant.", "Merchant.au.com.sheltuh", "merchant.AU.com", "merchant.au com", "merchant.au/com", "merchant_au"])(
      "refuses a merchant ID that isn't one (%s) in every profile, and never passes it on",
      (bad) => {
        for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "production" }]) {
          expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID: bad })).toThrow(
            /EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID must be an Apple merchant ID/,
          );
        }
        expect(stripePlugin({ EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID: bad })[1]).not.toHaveProperty("merchantIdentifier");
      },
    );

    it("takes the app's own publishable key when it's one, and only a live one in production", () => {
      const test = ["pk", "test", "Abc123"].join("_");
      const live = ["pk", "live", "Abc123"].join("_");
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: test })).not.toThrow();
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: live })).not.toThrow();
      }
      expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: live })).not.toThrow();
      expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production", EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: test })).toThrow(/must be a live key/);
      // A secret key is refused as one; anything else that isn't a publishable key too, in any profile.
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "production" }]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: ["sk", "live", "Abc123"].join("_") })).toThrow(/server-only secret/);
        for (const bad of ["pk_test_", "pk_test_ab c", "pk_prod_Abc123", "Abc123"]) {
          expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: bad })).toThrow(/must be a Stripe publishable key/);
        }
      }
      // Unset is fine: Stripe is set up with the order's key, at Pay.
      expect(() => assertReleaseEnv({ ...PUBLIC, APP_PROFILE: "production" })).not.toThrow();
    });

    it("builds with a well-formed merchant ID, and with none", () => {
      for (const profile of [{}, { APP_PROFILE: "development" }, { APP_PROFILE: "preview" }, { APP_PROFILE: "production" }]) {
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile, EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID: MERCHANT })).not.toThrow();
        expect(() => assertReleaseEnv({ ...PUBLIC, ...profile })).not.toThrow();
      }
    });
  });
});
