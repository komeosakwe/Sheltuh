import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ticketQrPayload } from "@/lib/ticket-code";
import { googleWalletConfigFromEnv, loadWalletConfig, normalisePem, type GoogleWalletConfig } from "@/lib/server/wallet/config";
import {
  buildGoogleSaveJwt,
  googleClassId,
  googleIdPart,
  googleObjectId,
  googleSaveUrl,
  GOOGLE_HERO_PATH,
  GOOGLE_LOGO_PATH,
  GOOGLE_SAVE_URL_BASE,
} from "@/lib/server/wallet/google";
import { localIsoWithOffset, passTimeZone, walletQrPayload } from "@/lib/server/wallet/pass-content";
import { decodeJwt, googleWalletEnv, rsaKeyPair, sampleTicket, TEST_EVENT_ID as EVENT_ID, TEST_ISSUER_ID, TEST_SERIAL, TEST_SERVICE_ACCOUNT } from "./helpers/wallet";
import { SHOW_YEAR } from "../test-utils/show-year";

// "Add to Google Wallet" (lib/server/wallet/google.ts, config.ts): the
// configuration's rules, and the signed "Save to Google Wallet" JWT, checked
// with a key pair made here. The routes are wallet-passes.test.ts.

function config(): { config: GoogleWalletConfig; publicKey: ReturnType<typeof rsaKeyPair>["publicKey"] } {
  const { env, keys } = googleWalletEnv();
  const result = googleWalletConfigFromEnv(env);
  if (!("config" in result)) throw new Error(`unexpected: ${result.problems.join("; ")}`);
  return { config: result.config, publicKey: keys.publicKey };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Google Wallet configuration", () => {
  it("is off, quietly, when none of its variables is set", () => {
    expect(googleWalletConfigFromEnv({})).toEqual({ problems: [] });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(loadWalletConfig("Google Wallet", () => googleWalletConfigFromEnv({}))).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it("is on with all three, the key as Vercel stores it (literal \\n, or pasted with its quotes)", () => {
    const { env, keys } = googleWalletEnv();
    expect(googleWalletConfigFromEnv(env)).toHaveProperty("config.issuerId", TEST_ISSUER_ID);
    const quoted = { ...env, GOOGLE_WALLET_PRIVATE_KEY: `"${env.GOOGLE_WALLET_PRIVATE_KEY}"` };
    expect(googleWalletConfigFromEnv(quoted)).toHaveProperty("config.serviceAccountEmail", TEST_SERVICE_ACCOUNT);
    const multiline = { ...env, GOOGLE_WALLET_PRIVATE_KEY: keys.privatePem };
    expect(googleWalletConfigFromEnv(multiline)).toHaveProperty("config");
    expect(normalisePem("\"-----BEGIN X-----\\nAB\\r\\nCD\\n-----END X-----\\n\"")).toBe("-----BEGIN X-----\nAB\nCD\n-----END X-----");
  });

  it("is off when one is missing or invalid, naming the variable and never its value", () => {
    const { env } = googleWalletEnv();
    const cases: [Record<string, string | undefined>, string][] = [
      [{ ...env, GOOGLE_WALLET_ISSUER_ID: undefined }, "GOOGLE_WALLET_ISSUER_ID isn't set"],
      [{ ...env, GOOGLE_WALLET_ISSUER_ID: "issuer-abc" }, "GOOGLE_WALLET_ISSUER_ID isn't an issuer ID"],
      [{ ...env, GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "" }, "GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL isn't set"],
      [{ ...env, GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "kome@gmail.com" }, "isn't a service account address"],
      [{ ...env, GOOGLE_WALLET_PRIVATE_KEY: undefined }, "GOOGLE_WALLET_PRIVATE_KEY isn't set"],
      [{ ...env, GOOGLE_WALLET_PRIVATE_KEY: "not a key" }, "GOOGLE_WALLET_PRIVATE_KEY isn't an RSA private key"],
      // A truncated paste.
      [{ ...env, GOOGLE_WALLET_PRIVATE_KEY: env.GOOGLE_WALLET_PRIVATE_KEY!.slice(0, 400) }, "GOOGLE_WALLET_PRIVATE_KEY isn't an RSA private key"],
    ];
    for (const [values, problem] of cases) {
      const result = googleWalletConfigFromEnv(values);
      expect(result).not.toHaveProperty("config");
      const problems = (result as { problems: string[] }).problems.join("; ");
      expect(problems).toContain(problem);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(loadWalletConfig("Google Wallet", () => result)).toBeUndefined();
      const logged = error.mock.calls.flat().join(" ");
      expect(logged).toContain("Google Wallet passes are off");
      for (const secret of [env.GOOGLE_WALLET_PRIVATE_KEY!.slice(40, 80), "kome@gmail.com", "issuer-abc", "not a key"]) {
        expect(logged).not.toContain(secret);
      }
      error.mockRestore();
    }
  });

  it("reading the configuration never throws: anything unexpected just turns the wallet off, logged without detail", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = loadWalletConfig("Google Wallet", () => {
      throw new Error("-----BEGIN PRIVATE KEY----- secret detail");
    });
    expect(result).toBeUndefined();
    expect(error).toHaveBeenCalledWith("Google Wallet passes are off: its configuration couldn't be read.");
    expect(error.mock.calls.flat().join(" ")).not.toContain("secret detail");
  });

  it("refuses a key that isn't RSA, or is under 2048 bits", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { env } = googleWalletEnv();
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const small = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    for (const key of [ec, small]) {
      expect(googleWalletConfigFromEnv({ ...env, GOOGLE_WALLET_PRIVATE_KEY: key })).not.toHaveProperty("config");
    }
  });
});

describe("the Save to Google Wallet JWT", () => {
  it("is RS256, signed by the service account's key, with Google's claims", () => {
    const { config: google, publicKey } = config();
    const jwt = buildGoogleSaveJwt(google, sampleTicket(), "https://sheltuh.com.au/", 1_800_000_000);
    const { header, claims, verified } = decodeJwt(jwt, publicKey);
    expect(verified).toBe(true);
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(claims).toMatchObject({
      iss: TEST_SERVICE_ACCOUNT,
      aud: "google",
      typ: "savetowallet",
      iat: 1_800_000_000,
      origins: ["https://sheltuh.com.au"],
    });
    expect(Object.keys(claims.payload)).toEqual(["eventTicketClasses", "eventTicketObjects"]);
    // Any other key doesn't verify it.
    expect(decodeJwt(jwt, rsaKeyPair().publicKey).verified).toBe(false);
    // Tampering breaks it.
    const [h, c, s] = jwt.split(".");
    const forged = Buffer.from(JSON.stringify({ ...claims, iss: "attacker@evil.iam.gserviceaccount.com" })).toString("base64url");
    expect(decodeJwt(`${h}.${forged}.${s}`, publicKey).verified).toBe(false);
    expect(c).not.toBe(forged);
    expect(googleSaveUrl(jwt)).toBe(`${GOOGLE_SAVE_URL_BASE}${jwt}`);
    expect(GOOGLE_SAVE_URL_BASE).toBe("https://pay.google.com/gp/v/save/");
  });

  it("carries one class (the event) and one object (the ticket), the barcode exactly the ticket's existing QR payload", () => {
    const { config: google, publicKey } = config();
    const ticket = sampleTicket();
    const { claims } = decodeJwt(buildGoogleSaveJwt(google, ticket, "https://sheltuh.com.au"), publicKey);
    const [cls] = claims.payload.eventTicketClasses;
    const [object] = claims.payload.eventTicketObjects;
    expect(claims.payload.eventTicketClasses).toHaveLength(1);
    expect(claims.payload.eventTicketObjects).toHaveLength(1);

    expect(cls.id).toBe(`${TEST_ISSUER_ID}.sheltuh-event-${EVENT_ID}`);
    expect(object.id).toBe(`${TEST_ISSUER_ID}.sheltuh-ticket-${TEST_SERIAL}`);
    expect(object.classId).toBe(cls.id);
    for (const id of [cls.id, object.id]) expect(id).toMatch(/^\d+\.[A-Za-z0-9._-]+$/);

    expect(object.barcode).toEqual({ type: "QR_CODE", value: "SH1:7KQM-2HXD", alternateText: "7KQM-2HXD" });
    expect(object.barcode.value).toBe(ticketQrPayload(ticket.code));

    expect(cls).toMatchObject({
      issuerName: "Sheltüh",
      reviewStatus: "UNDER_REVIEW",
      eventName: { defaultValue: { language: "en-AU", value: "Neon Static" } },
      venue: {
        name: { defaultValue: { language: "en-AU", value: "The Tote" } },
        address: { defaultValue: { language: "en-AU", value: "71 Johnston St, Collingwood" } },
      },
      // The venue's local time with its offset (AEDT in March).
      dateTime: { start: `${SHOW_YEAR}-03-06T20:00:00+11:00`, end: `${SHOW_YEAR}-03-06T23:30:00+11:00` },
      // The designer's 20 Nov 2026 frame: a white card, the new logo and banner (new file names: see below).
      logo: { sourceUri: { uri: "https://sheltuh.com.au/wallet/google-logo-v2.png" } },
      heroImage: { sourceUri: { uri: "https://sheltuh.com.au/wallet/google-hero-v2.png" } },
      hexBackgroundColor: "#ffffff",
      // "Support", in the details under the card.
      linksModuleData: { uris: [{ id: "support", uri: "mailto:support@sheltuh.com.au", description: "Contact support" }] },
    });
    expect(object).toMatchObject({
      state: "ACTIVE",
      ticketType: { defaultValue: { language: "en-AU", value: "General admission" } },
      ticketNumber: "2 of 3",
      hexBackgroundColor: "#ffffff",
    });
    expect(object).not.toHaveProperty("seatInfo");
    expect(object.textModulesData).toEqual([
      // The card's row, with the frame's sentence-case labels.
      { id: "date", header: "Date", body: "Sat 6 Mar" },
      { id: "time", header: "Time", body: "8–11:30 pm" },
      { id: "ticket", header: "Ticket", body: "General admission" },
      // The card's second row: which of the order's three tickets this is (it has no seat to tell it by).
      { id: "which", header: "Ticket number", body: "2 of 3" },
      // The details under the card. The year is here: the row's date has none.
      { id: "when", header: "When", body: `Sat 6 Mar ${SHOW_YEAR}, 8:00 pm – 11:30 pm AEDT` },
      { id: "order", header: "Order reference", body: "#7C1F2E0A" },
    ]);
  });

  it("the card's rows are the frame's Date, Time and Ticket, then the seat or the ticket's number, each naming a text module the object carries", () => {
    const { config: google, publicKey } = config();
    const item = (id: string) => ({ firstValue: { fields: [{ fieldPath: `object.textModulesData['${id}']` }] } });
    const seated = sampleTicket({ seat: { section: "Stalls", row: "F", seat: "12", kind: "standard" } });
    const { payload } = decodeJwt(buildGoogleSaveJwt(google, seated, "https://sheltuh.com.au"), publicKey).claims;
    const [cls] = payload.eventTicketClasses;
    const [object] = payload.eventTicketObjects;
    expect(cls.classTemplateInfo).toEqual({
      cardTemplateOverride: {
        cardRowTemplateInfos: [
          { threeItems: { startItem: item("date"), middleItem: item("time"), endItem: item("ticket") } },
          { oneItem: { item: item("which") } },
        ],
      },
    });
    // Every module a row names is on the object, once. Row 2's is the seat for a seated ticket, the ticket's
    // number for an unseated one of several, and absent for an order of one (the frame's card: one row).
    const ids = (o: { textModulesData: { id: string }[] }) => o.textModulesData.map((m) => m.id);
    const objectOf = (overrides: Parameters<typeof sampleTicket>[0]) =>
      decodeJwt(buildGoogleSaveJwt(google, sampleTicket(overrides), "https://sheltuh.com.au"), publicKey).claims.payload.eventTicketObjects[0];
    expect(ids(object)).toEqual(["date", "time", "ticket", "which", "when", "order"]);
    expect(object.textModulesData).toContainEqual({ id: "which", header: "Seat", body: "Stalls · Row F · Seat 12" });
    // Its number is still on the object, under Google's own label in the details.
    expect(object.ticketNumber).toBe("2 of 3");
    const several = objectOf({});
    expect(ids(several)).toEqual(["date", "time", "ticket", "which", "when", "order"]);
    expect(several.textModulesData).toContainEqual({ id: "which", header: "Ticket number", body: "2 of 3" });
    expect(ids(objectOf({ ticketNumber: 1, ticketCount: 1 }))).toEqual(["date", "time", "ticket", "when", "order"]);
    // The class is the event's, shared by every ticket: the same rows whatever the ticket.
    expect(decodeJwt(buildGoogleSaveJwt(google, sampleTicket(), "https://sheltuh.com.au"), publicKey).claims.payload.eventTicketClasses[0].classTemplateInfo).toEqual(
      cls.classTemplateInfo,
    );
  });

  it("the row shows the frame's own ticket as the frame writes it, and cuts a long value (the whole name stays in ticketType)", () => {
    const { config: google, publicKey } = config();
    const modules = (overrides: Parameters<typeof sampleTicket>[0]) => {
      const [object] = decodeJwt(buildGoogleSaveJwt(google, sampleTicket(overrides), "https://sheltuh.com.au"), publicKey).claims.payload.eventTicketObjects;
      return { object, row: Object.fromEntries((object.textModulesData as { id: string; body: string }[]).map((m) => [m.id, m.body])) };
    };
    const framed = modules({
      startsAt: "2026-11-14T06:00:00.000Z",
      endsAt: "2026-11-14T10:00:00.000Z",
      ticketTypeName: "Second release",
      ticketNumber: 1,
      ticketCount: 1,
    });
    expect(framed.row).toMatchObject({ date: "Sat 14 Nov", time: "5–9 pm", ticket: "Second release" });

    const long = modules({ ticketTypeName: "N".repeat(150), ticketNumber: 1, ticketCount: 1 });
    expect(long.row.ticket).toBe(`${"N".repeat(39)}…`);
    expect(long.object.ticketType.defaultValue.value).toBe("N".repeat(150));
    // Cut by character, never through one.
    expect(modules({ ticketTypeName: "🎟".repeat(60), ticketNumber: 1, ticketCount: 1 }).row.ticket).toBe(`${"🎟".repeat(39)}…`);
    expect(modules({ ticketTypeName: "N".repeat(40), ticketNumber: 1, ticketCount: 1 }).row.ticket).toBe("N".repeat(40));
  });

  it("new artwork has new file names; the files Google's older classes point at are still served", () => {
    expect(GOOGLE_LOGO_PATH).toBe("/wallet/google-logo-v2.png");
    expect(GOOGLE_HERO_PATH).toBe("/wallet/google-hero-v2.png");
    const size = (file: string) => {
      const png = readFileSync(path.join(process.cwd(), "public", file));
      expect(png.subarray(1, 4).toString("latin1"), file).toBe("PNG");
      return [png.readUInt32BE(16), png.readUInt32BE(20)];
    };
    // Google's sizes: a square logo (cropped to a circle), a 1032 x 336 banner.
    expect(size(GOOGLE_LOGO_PATH)).toEqual([660, 660]);
    expect(size(GOOGLE_HERO_PATH)).toEqual([1032, 336]);
    expect(size("/wallet/google-logo.png")).toEqual([660, 660]);
    expect(size("/wallet/google-hero.png")).toEqual([1032, 336]);
  });

  it("names a seat, and a code that isn't a canonical one gets no barcode, only its entry code", () => {
    const { config: google, publicKey } = config();
    const seated = sampleTicket({ seat: { section: "Stalls", row: "F", seat: "12", kind: "standard" } });
    const [object] = decodeJwt(buildGoogleSaveJwt(google, seated, "https://sheltuh.com.au"), publicKey).claims.payload.eventTicketObjects;
    expect(object.seatInfo).toEqual({
      seat: { defaultValue: { language: "en-AU", value: "12" } },
      row: { defaultValue: { language: "en-AU", value: "F" } },
      section: { defaultValue: { language: "en-AU", value: "Stalls" } },
    });

    const legacy = sampleTicket({ code: "legacy-code", qrPayload: walletQrPayload("legacy-code") });
    const [old] = decodeJwt(buildGoogleSaveJwt(google, legacy, "https://sheltuh.com.au"), publicKey).claims.payload.eventTicketObjects;
    expect(old).not.toHaveProperty("barcode");
    expect(old.textModulesData).toContainEqual({ id: "code", header: "Entry code", body: "legacy-code" });
  });

  it("one ticket's save URL stays under 5 KB, even at the longest field lengths the API accepts", () => {
    const { config: google } = config();
    // The database's and the API's limits: title 150, venue name 150, address 250, suburb 100, ticket type
    // name 150, seat labels 40 / 10 / 10 (lib/server/event-input.ts, lib/seating/template.ts).
    const longest = sampleTicket({
      eventTitle: "T".repeat(150),
      venueName: "V".repeat(150),
      venueAddress: "A".repeat(250),
      suburb: "S".repeat(100),
      ticketTypeName: "N".repeat(150),
      seat: { section: "X".repeat(40), row: "R".repeat(10), seat: "9".repeat(10), kind: "standard" },
    });
    const length = googleSaveUrl(buildGoogleSaveJwt(google, longest, "https://sheltuh.com.au")).length;
    expect(length).toBeLessThan(5120);
  });

  it("holds nothing about the buyer or the order beyond its short reference", () => {
    const { config: google, publicKey } = config();
    const raw = JSON.stringify(decodeJwt(buildGoogleSaveJwt(google, sampleTicket(), "https://sheltuh.com.au"), publicKey).claims);
    expect(raw).not.toMatch(/@example\.com|ord_|buyer|email/i);
  });

  it("ids keep to Google's characters; times carry the zone's offset either side of daylight saving", () => {
    expect(googleIdPart("sheltuh-event-a b/c_d.e~f")).toBe("sheltuh-event-abc_d.ef");
    expect(googleClassId("123", "a!b")).toBe("123.sheltuh-event-ab");
    expect(googleObjectId("123", TEST_SERIAL)).toBe(`123.sheltuh-ticket-${TEST_SERIAL}`);
    // Only a serial: never a code, a uuid with its dashes, or anything else.
    for (const bad of ["7KQM-2HXD", "3f2b9c4e-8a1d-4f6b-9e0c-7a5d2b8e1f43", TEST_SERIAL.toUpperCase(), ""]) {
      expect(() => googleObjectId("123", bad)).toThrow();
    }
    expect(localIsoWithOffset(`${SHOW_YEAR}-07-10T10:00:00.000Z`, "Australia/Melbourne")).toBe(`${SHOW_YEAR}-07-10T20:00:00+10:00`);
    expect(localIsoWithOffset(`${SHOW_YEAR}-01-10T09:00:00.000Z`, "Australia/Melbourne")).toBe(`${SHOW_YEAR}-01-10T20:00:00+11:00`);
    expect(localIsoWithOffset(`${SHOW_YEAR}-01-10T09:00:00.000Z`, "Australia/Perth")).toBe(`${SHOW_YEAR}-01-10T17:00:00+08:00`);
    expect(localIsoWithOffset(`${SHOW_YEAR}-01-10T09:00:00.000Z`, "Australia/Lord_Howe")).toBe(`${SHOW_YEAR}-01-10T20:00:00+11:00`);
    expect(localIsoWithOffset(`${SHOW_YEAR}-07-10T09:00:00.000Z`, "Australia/Lord_Howe")).toBe(`${SHOW_YEAR}-07-10T19:30:00+10:30`);
    expect(passTimeZone()).toBe("Australia/Melbourne");
  });
});
