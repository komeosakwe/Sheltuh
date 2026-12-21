import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { act, renderHook } from "@testing-library/react-native";
import { APP_ID, DEV_APP_ID } from "../app.config";
import { redirectSystemPath } from "~/app/+native-intent";
import { forwardStripeRedirect, isStripeRedirect, noteStripeReady, stripeReturnUrl, useStripeRedirects } from "~/fan/checkout/stripe-redirect";
import { APP_SCHEMES, resolveDeepLink, SITE_ORIGIN } from "~/fan/deep-link";
import { useSiteLinks } from "~/fan/site-link";

jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));
// Jest has no app manifest for expo-linking to read the scheme from: as a store build's would answer.
jest.mock("expo-linking", () => ({ ...jest.requireActual("expo-linking"), createURL: jest.fn((path: string) => `au.com.sheltuh.app://${path}`) }));
const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

const SLUG = "rooftop-jazz-2026";
const ORGANISER = "0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b";
const REF = "k7m2qx";
const SITE = "https://sheltuh.com.au";

/** Both ways the system hands a link over: at launch and while the app runs. */
const redirect = (path: string) => {
  const atLaunch = redirectSystemPath({ path, initial: true });
  const running = redirectSystemPath({ path, initial: false });
  expect(running).toBe(atLaunch);
  return atLaunch;
};

beforeEach(async () => {
  // Nothing left waiting from an earlier test: a mount opens it, then the count starts again.
  await (await renderHook(() => useSiteLinks())).unmount();
  openBrowser.mockClear();
});

describe("resolveDeepLink and redirectSystemPath", () => {
  it("knows the site and the app's own schemes (app.config.ts)", () => {
    expect(SITE_ORIGIN).toBe(SITE);
    expect(APP_SCHEMES).toEqual([APP_ID, DEV_APP_ID]);
  });

  it.each([
    [`${SITE}/events/${SLUG}`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}/`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}#tickets`, `/events/${SLUG}`],
    [`/events/${SLUG}`, `/events/${SLUG}`],
    [`${APP_ID}://events/${SLUG}`, `/events/${SLUG}`],
    [`${APP_ID}:///events/${SLUG}`, `/events/${SLUG}`],
    [`${DEV_APP_ID}://events/${SLUG}`, `/events/${SLUG}`],
  ])("opens an event page: %s → %s", (input, expected) => {
    expect(redirect(input)).toBe(expected);
  });

  it.each([
    [`${SITE}/events/${SLUG}?ref=${REF}`, `/events/${SLUG}?ref=${REF}`],
    [`${SITE}/events/${SLUG}?utm_source=ig&ref=${REF}&x=<b>`, `/events/${SLUG}?ref=${REF}`],
    [`${SITE}/events/${SLUG}?ref=${REF.toUpperCase()}`, `/events/${SLUG}?ref=${REF}`],
    [`${SITE}/events/${SLUG}/seats?ref=${REF}`, `/seats/${SLUG}?ref=${REF}`],
    [`${SITE}/events/${SLUG}/seats?ref=bad`, `/seats/${SLUG}`],
    [`${APP_ID}://events/${SLUG}?ref=${REF}`, `/events/${SLUG}?ref=${REF}`],
    [`${SITE}/events/${SLUG}?utm_source=ig&fbclid=abc`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}?ref=bad`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}?ref=k7m2q0`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}?ref=${REF}%26next%3D%2Fdoor`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}?ref=${REF}&ref=abcdef`, `/events/${SLUG}`],
    [`${SITE}/events/${SLUG}?xref=${REF}`, `/events/${SLUG}`],
  ])("keeps only a well-formed ref, passed on to checkout: %s → %s", (input, expected) => {
    expect(redirect(input)).toBe(expected);
  });

  it.each([
    [`${SITE}/events/${SLUG}/seats`, `/seats/${SLUG}`],
    [`${SITE}/events/${SLUG}/seats/`, `/seats/${SLUG}`],
    [`${APP_ID}://events/${SLUG}/seats`, `/seats/${SLUG}`],
    [`/events/${SLUG}/seats`, `/seats/${SLUG}`],
  ])("opens the app's seat picker for an event's seat page: %s → %s", (input, expected) => {
    expect(redirect(input)).toBe(expected);
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it.each(["calendar.ics", "story-card", "seats/extra", "anything"])("takes /events/{slug}/%s to the event page", (sub) => {
    expect(redirect(`${SITE}/events/${SLUG}/${sub}`)).toBe(`/events/${SLUG}`);
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it("opens an organiser's page by id", () => {
    expect(redirect(`${SITE}/organisers/${ORGANISER}`)).toBe(`/organisers/${ORGANISER}`);
    expect(redirect(`${APP_ID}://organisers/${ORGANISER}`)).toBe(`/organisers/${ORGANISER}`);
    expect(redirect(`${SITE}/organisers/${ORGANISER}?ref=${REF}`)).toBe(`/organisers/${ORGANISER}`);
  });

  it.each([
    // The app's own screens no link may reach, by any source.
    `${SITE}/door`,
    `${SITE}/door/${ORGANISER}`,
    `${SITE}/sign-in`,
    `${SITE}/reset-password`,
    `${SITE}/acknowledgements`,
    `${APP_ID}://door`,
    `${APP_ID}://door/${ORGANISER}/review`,
    `${APP_ID}:///sign-in`,
    `${APP_ID}://reset-password?code=123456`,
    `${APP_ID}://acknowledgements`,
    `${DEV_APP_ID}://door`,
    "/door",
    `/door/${ORGANISER}`,
    "/sign-in",
    "/me",
    "/search",
    // Organisers: only a lower-case uuid, nothing under it.
    `${SITE}/organisers/apply`,
    `${SITE}/organisers/join`,
    `${SITE}/organisers/submit`,
    `${SITE}/organisers/${ORGANISER.toUpperCase()}`,
    `${SITE}/organisers/${ORGANISER}/events`,
    `${SITE}/organisers/${ORGANISER.slice(1)}`,
    `${APP_ID}://organisers/apply`,
    // Events: a well-formed, lower-case slug only.
    `${SITE}/events`,
    `${SITE}/events/`,
    `${SITE}/events/Rooftop-Jazz`,
    `${SITE}/Events/${SLUG}`,
    `${SITE}/events/${SLUG}-`,
    `${SITE}/events/a--b`,
    `${SITE}/events/a%2Fb`,
    `${SITE}/events/${SLUG}%2F..%2Fdoor`,
    `${SITE}/events/..`,
    `${SITE}/events/../door`,
    `${SITE}/events/${SLUG}/../../door`,
    `${SITE}/events/${SLUG}/./seats`,
    `${SITE}/events/${SLUG}//seats`,
    `${SITE}/events/${SLUG}/a%2Fb`,
    `${SITE}/events/${SLUG}/a\\b`,
    `${SITE}/events//${SLUG}`,
    `${SITE}/events/${"a".repeat(201)}`,
    "/events/../door",
    `${APP_ID}://events/../door`,
    // Other sources.
    `http://sheltuh.com.au/events/${SLUG}`,
    `HTTPS://sheltuh.com.au/events/${SLUG}`,
    `https://SHELTUH.COM.AU/events/${SLUG}`,
    `https://sheltuh.com.au:443/events/${SLUG}`,
    `https://sheltuh.com.au.:443/events/${SLUG}`,
    `https://sheltuh.com.au./events/${SLUG}`,
    `https://sheltuh.com.au.evil.example/events/${SLUG}`,
    `https://sheltuh.com.au@evil.example/events/${SLUG}`,
    `https://user@sheltuh.com.au/events/${SLUG}`,
    `https://user:pw@sheltuh.com.au/events/${SLUG}`,
    `https://www.sheltuh.com.au/events/${SLUG}`,
    `https://evil.example/events/${SLUG}`,
    `https://evil.example/?u=https://sheltuh.com.au/events/${SLUG}`,
    `https://evil.example/organisers/${ORGANISER}`,
    `//evil.example/events/${SLUG}`,
    `javascript:alert(1)//sheltuh.com.au/events/${SLUG}`,
    `exp://192.168.1.20:8081/--/events/${SLUG}`,
    `au.com.sheltuh.application://events/${SLUG}`,
    `com.other.app://events/${SLUG}`,
    `${APP_ID}:/events/${SLUG}`,
    `${APP_ID}://expo-development-client/?url=http%3A%2F%2F192.168.1.20%3A8081`,
    // Malformed.
    "",
    " ",
    `events/${SLUG}`,
    `/events/${SLUG} `,
    `${SITE}/events/${SLUG}\n`,
    `${SITE}/events/rooftop‑jazz`,
    `${SITE}/events/${SLUG}?ref=${"a".repeat(3000)}`,
    "not a url",
    "%%%",
    "https://",
    "/",
  ])("goes to Scene for %j", (input) => {
    expect(redirect(input)).toBe("/");
    // The browser only ever gets this very link, and only when it's on sheltuh.com.au (see below).
    const { openInBrowser } = resolveDeepLink(input);
    if (openInBrowser !== null) {
      expect(openInBrowser).toBe(input);
      expect(input.startsWith(`${SITE}/`)).toBe(true);
    }
  });

  it("goes to Scene for a site link whose host only starts with sheltuh.com.au, with no browser", () => {
    expect(resolveDeepLink(`${SITE}evil.example/events/${SLUG}`)).toEqual({ path: "/", openInBrowser: null });
    expect(resolveDeepLink(`${SITE}:8443/events/${SLUG}`)).toEqual({ path: "/", openInBrowser: null });
  });

  it("never throws, whatever it's given", () => {
    const weird: unknown[] = [
      null,
      undefined,
      42,
      {},
      [],
      Symbol("link"),
      () => "/events/x",
      {
        toString: () => {
          throw new Error("boom");
        },
      },
    ];
    for (const input of weird) {
      expect(resolveDeepLink(input)).toEqual({ path: "/", openInBrowser: null });
    }
  });

  it("never throws even when its argument does", () => {
    const hostile = {
      get path(): string {
        throw new Error("boom");
      },
      initial: true,
    };
    expect(redirectSystemPath(hostile)).toBe("/");
  });

  it.each([
    // The fan side's account screens: only ever pushed from inside the app (the Save or Follow prompt, Me).
    "/account/sign-in",
    "/account/sign-up",
    "/account/verify-email?email=fan%40example.com",
    "/account/reset-password",
    "/account",
    `${APP_ID}://account/sign-in`,
    `${APP_ID}:///account/sign-up`,
    `${APP_ID}://account/verify-email?email=fan%40example.com`,
    `${DEV_APP_ID}://account/reset-password`,
    `${SITE}/account/sign-in`,
    `${SITE}/account/verify-email?email=fan%40example.com`,
    "/(fan)/account/sign-in",
  ])("never opens the fan's account screen %s: it lands on Scene", (url) => {
    expect(redirect(url)).toBe("/");
    expect(resolveDeepLink(url).path).toBe("/");
  });

  it.each([
    "com.googleusercontent.apps.123456789012-iosclient0def:/oauth2redirect/google?state=abc&code=xyz",
    "com.googleusercontent.apps.123456789012-iosclient0def://",
    "COM.GOOGLEUSERCONTENT.APPS.123456789012-iosclient0def:/oauth2redirect",
  ])("stays put for Google's sign-in return while the app runs (%s), and lands on Scene at launch", (url) => {
    expect(redirectSystemPath({ path: url, initial: false })).toBeNull();
    expect(redirectSystemPath({ path: url, initial: true })).toBe("/");
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it("goes to Scene for a scheme that only looks like Google's", () => {
    for (const url of ["com.googleusercontent.app.123-abc:/oauth2redirect", "https://com.googleusercontent.apps.123-abc/", "/com.googleusercontent.apps.123-abc"]) {
      expect(redirectSystemPath({ path: url, initial: false })).toBe("/");
    }
  });

  it.each([
    `${APP_ID}://stripe-redirect`,
    `${APP_ID}:///stripe-redirect`,
    `${APP_ID}://stripe-redirect?payment_intent=pi_123&redirect_status=succeeded`,
    `${DEV_APP_ID}://stripe-redirect/`,
    "exp://192.168.1.20:8081/--/stripe-redirect",
    "exp://u.expo.dev/abc/--/stripe-redirect?x=1",
    // Stripe's iOS SDK returns confirmPayment's bank page to `<urlScheme>://safepay` (Mappers.swift mapToReturnURL).
    `${APP_ID}://safepay?payment_intent_client_secret=pi_123_secret_abc`,
    `${APP_ID}://safepay`,
    `${DEV_APP_ID}://safepay/?payment_intent_client_secret=pi_123_secret_abc`,
  ])("leaves Stripe's return from a bank's page to Stripe while the app runs (%s), and lands on Scene at launch", (url) => {
    expect(isStripeRedirect(url)).toBe(true);
    expect(redirectSystemPath({ path: url, initial: false })).toBeNull();
    expect(redirectSystemPath({ path: url, initial: true })).toBe("/");
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it.each([
    `${SITE}/stripe-redirect`,
    "/stripe-redirect",
    `${APP_ID}://stripe-redirect-x`,
    `${APP_ID}://events/stripe-redirect`,
    `${APP_ID}://stripe-redirect/../events/x`,
    "evil.app://stripe-redirect",
    "exp://host/stripe-redirect",
    `${SITE}/safepay?payment_intent_client_secret=pi_123_secret_abc`,
    "/safepay",
    `${APP_ID}://safepay-x`,
    `${APP_ID}://events/safepay`,
    "evil.app://safepay",
    "exp://192.168.1.20:8081/--/safepay",
  ])("is never fooled by something that only looks like Stripe's return (%s)", (url) => {
    expect(isStripeRedirect(url)).toBe(false);
    expect(redirectSystemPath({ path: url, initial: false })).not.toBeNull();
  });

  it("gives Stripe this build's own return URL (expo-linking's, from the app's scheme)", () => {
    expect(stripeReturnUrl()).toBe(`${APP_ID}://stripe-redirect`);
    expect(jest.mocked(Linking.createURL)).toHaveBeenCalledWith("stripe-redirect");
    expect(isStripeRedirect(stripeReturnUrl())).toBe(true);
  });

  describe("the root layout hands Stripe's return to Stripe (useStripeRedirects)", () => {
    const SAFEPAY = `${APP_ID}://safepay?payment_intent_client_secret=pi_123_secret_abc`;
    afterEach(() => noteStripeReady(null));

    it("forwards a return once Stripe is set up, whatever screen is up, and nothing else", () => {
      const handleURLCallback = jest.fn(async () => true);
      expect(forwardStripeRedirect(SAFEPAY)).toBe(false);
      noteStripeReady({ handleURLCallback });
      expect(forwardStripeRedirect(SAFEPAY)).toBe(true);
      expect(forwardStripeRedirect(`${APP_ID}://stripe-redirect?x=1`)).toBe(true);
      expect(forwardStripeRedirect(`${SITE}/events/${SLUG}`)).toBe(false);
      expect(forwardStripeRedirect(undefined)).toBe(false);
      expect(handleURLCallback.mock.calls).toEqual([[SAFEPAY], [`${APP_ID}://stripe-redirect?x=1`]]);
    });

    it("never throws on a broken SDK", () => {
      noteStripeReady({
        handleURLCallback: () => {
          throw new Error("native");
        },
      });
      expect(forwardStripeRedirect(SAFEPAY)).toBe(true);
      noteStripeReady({ handleURLCallback: jest.fn(async () => Promise.reject(new Error("native"))) });
      expect(forwardStripeRedirect(SAFEPAY)).toBe(true);
    });

    it("listens to the system's URLs while mounted", async () => {
      const handleURLCallback = jest.fn(async () => true);
      noteStripeReady({ handleURLCallback });
      const { Linking: RNLinking } = jest.requireActual<typeof import("react-native")>("react-native");
      const listeners: ((event: { url: string }) => void)[] = [];
      const remove = jest.fn();
      const add = jest.spyOn(RNLinking, "addEventListener").mockImplementation((_type, listener) => {
        listeners.push(listener as (event: { url: string }) => void);
        return { remove } as unknown as ReturnType<typeof RNLinking.addEventListener>;
      });
      try {
        const hook = await renderHook(() => useStripeRedirects());
        expect(listeners).toHaveLength(1);
        listeners.forEach((listener) => listener({ url: SAFEPAY }));
        expect(handleURLCallback).toHaveBeenCalledWith(SAFEPAY);
        await hook.unmount();
        expect(remove).toHaveBeenCalled();
      } finally {
        add.mockRestore();
      }
    });
  });

  describe("a sheltuh.com.au page the app doesn't show", () => {
    it.each([
      `${SITE}/checkout/success?session_id=cs_123`,
      `${SITE}/tickets/accept?token=abc#x`,
      `${SITE}/organisers/apply`,
      `${SITE}/organisers/join#token=abc`,
      `${SITE}/door`,
      `${SITE}/sign-in`,
      `${SITE}/help`,
      `${SITE}/events`,
      `${SITE}/Events/${SLUG}`,
      `${SITE}/organisers/${ORGANISER}/events`,
    ])("lands on Scene and opens %s, as it is, in the in-app browser", (url) => {
      expect(resolveDeepLink(url)).toEqual({ path: "/", openInBrowser: url });
    });

    it.each([
      `${SITE}`,
      `${SITE}/`,
      `${SITE}?next=/door`,
      `${SITE}/events/`,
      `${SITE}/events/Bad-Slug`,
      `${SITE}/events/../door`,
      `${SITE}/organisers/${ORGANISER.toUpperCase()}`, `${SITE}/events/${SLUG}/a%2Fb`, `${SITE}/organisers/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz`])(
      "doesn't open %s in the browser: Scene is the home page, and the app's link filters would take it straight back",
      (url) => {
        expect(resolveDeepLink(url)).toEqual({ path: "/", openInBrowser: null });
      },
    );

    it("never for the app's scheme, a bare path or another site", () => {
      for (const input of [
        `${APP_ID}://checkout/success`,
        `${DEV_APP_ID}://door`,
        "/checkout/success",
        "https://evil.example/checkout/success",
        "http://sheltuh.com.au/help",
        "https://www.sheltuh.com.au/help",
        "https://sheltuh.com.au:443/help",
        "https://user@sheltuh.com.au/help",
        "https://sheltuh.com.au@evil.example/help",
        "https://sheltuh.com.au.evil.example/help",
        "https://SHELTUH.COM.AU/help",
        "//sheltuh.com.au/help",
      ]) {
        expect(resolveDeepLink(input)).toEqual({ path: "/", openInBrowser: null });
      }
    });

    it("never opens an encoded path in the browser: Android's filters match it decoded, so it may be one they took", () => {
      for (const input of [
        `${SITE}/%65vents/x`,
        `${SITE}/events%2Fx`,
        `${SITE}/organisers/%30b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b`,
        `${SITE}/organisers/%6Aoin/abc-abcd-abcd-abcd-abcdefghijkl`,
      ]) {
        expect(resolveDeepLink(input)).toEqual({ path: "/", openInBrowser: null });
      }
    });

    it("opens it once the app is mounted when it launched the app, and at once while the app runs", async () => {
      const url = `${SITE}/tickets/accept?token=abc`;
      expect(redirectSystemPath({ path: url, initial: true })).toBe("/");
      expect(openBrowser).not.toHaveBeenCalled();

      const { unmount } = await renderHook(() => useSiteLinks());
      expect(openBrowser).toHaveBeenCalledTimes(1);
      expect(openBrowser).toHaveBeenCalledWith(url);

      const later = `${SITE}/help`;
      await act(async () => {
        expect(redirectSystemPath({ path: later, initial: false })).toBe("/");
      });
      expect(openBrowser).toHaveBeenCalledTimes(2);
      expect(openBrowser).toHaveBeenLastCalledWith(later);

      // App links never reach the browser.
      redirectSystemPath({ path: `${SITE}/events/${SLUG}`, initial: false });
      expect(openBrowser).toHaveBeenCalledTimes(2);
      await unmount();
    });

    it("survives the browser failing to open", async () => {
      openBrowser.mockRejectedValueOnce(new Error("Another browser is already open"));
      const { unmount } = await renderHook(() => useSiteLinks());
      await act(async () => {
        expect(redirectSystemPath({ path: `${SITE}/help`, initial: false })).toBe("/");
      });
      expect(openBrowser).toHaveBeenCalledTimes(1);
      await unmount();
    });
  });
});
