import { describe, expect, it } from "vitest";
import { buildCampaignLink } from "@/lib/campaign-links";
import {
  browserOptsOut,
  campaignParamValue,
  isExcludedPath,
  isExcludedUrl,
  redactErrorMessage,
  sanitizeExceptionList,
  sanitizePathname,
  sanitizePostHogEvent,
  sanitizeUrl,
  sanitizeVercelEvent,
} from "@/lib/analytics-privacy";

const ORIGIN = "https://sheltuh.com.au";

describe("sanitizeUrl", () => {
  it("drops the fragment on every page (the emailed-link tokens live there)", () => {
    for (const path of ["/waitlist/confirm", "/waitlist/leave", "/newsletter/confirm", "/following/unsubscribe", "/holder-messages/stop", "/invite", "/organisers/join", "/checkout/confirm", "/tickets/accept"]) {
      expect(sanitizeUrl(`${ORIGIN}${path}#token=abc123secret`)).toBe(`${ORIGIN}${path}`);
    }
    expect(sanitizeUrl(`${ORIGIN}/events/night-market#tickets`)).toBe(`${ORIGIN}/events/night-market`);
  });

  it("drops every query parameter but utm_* on the sensitive pages", () => {
    expect(sanitizeUrl(`${ORIGIN}/checkout/success?session_id=ord_123abc&utm_source=instagram`)).toBe(
      `${ORIGIN}/checkout/success?utm_source=instagram`,
    );
    expect(sanitizeUrl(`${ORIGIN}/auth/callback?code=one-time-code&next=%2Faccount`)).toBe(`${ORIGIN}/auth/callback`);
    expect(sanitizeUrl(`${ORIGIN}/checkout/pay?order=ord_9&client_secret=pi_1_secret_x`)).toBe(`${ORIGIN}/checkout/pay`);
    expect(sanitizeUrl(`${ORIGIN}/invite?token=abc`)).toBe(`${ORIGIN}/invite`);
  });

  it("keeps utm_* (and only those) on all routes", () => {
    const url = `${ORIGIN}/events/night-market?utm_source=tiktok&utm_medium=bio&utm_campaign=spring&utm_content=reel-1&utm_term=jazz&ref=ab3def7h&gclid=zzz&fbclid=yyy&q=secret`;
    expect(sanitizeUrl(url)).toBe(
      `${ORIGIN}/events/night-market?utm_source=tiktok&utm_medium=bio&utm_campaign=spring&utm_term=jazz&utm_content=reel-1`,
    );
    expect(sanitizeUrl(`${ORIGIN}/search?q=jazz&near=Fitzroy`)).toBe(`${ORIGIN}/search`);
    expect(sanitizeUrl(`${ORIGIN}/?utm_source=email&utm_medium=newsletter&utm_campaign=launch`)).toBe(
      `${ORIGIN}/?utm_source=email&utm_medium=newsletter&utm_campaign=launch`,
    );
  });

  it("keeps the values the Campaign links page makes, whole", () => {
    const link = buildCampaignLink({
      origin: ORIGIN,
      path: "/events/night-market",
      source: "Instagram",
      medium: "bio",
      campaign: "Spring Launch",
      content: "reel 1",
    });
    expect(link).toBe(`${ORIGIN}/events/night-market?utm_source=instagram&utm_medium=bio&utm_campaign=spring-launch&utm_content=reel-1`);
    expect(sanitizeUrl(link ?? "")).toBe(link);
    for (const value of ["instagram", "tiktok", "ig_story", "spring-launch", "reel-1", "q4_2026", "z".repeat(50)]) {
      expect(campaignParamValue(value)).toBe(value);
    }
    // Upper case is lowered, as the page would have.
    expect(campaignParamValue("Instagram")).toBe("instagram");
    expect(sanitizeUrl(`${ORIGIN}/?utm_source=TikTok`)).toBe(`${ORIGIN}/?utm_source=tiktok`);
  });

  it("drops a campaign parameter whose value is not that shape (a crafted link), and only that parameter", () => {
    const crafted = [
      "someone@example.com",
      "someone%40example.com",
      "Alice Nguyen",
      "alice%20nguyen",
      "a".repeat(51),
      "x".repeat(200),
      "3f9a8c4b1d2e4f6a8b0c1d2e3f4a5b6c",
      "6f1c2b9e-1111-4222-8333-944455556666",
      "ord_0123456789abcdef",
      "sk_live_abc.def",
      "a/b",
      "-leading",
      "<script>",
      "",
    ];
    for (const value of crafted) {
      expect(campaignParamValue(value), `value ${JSON.stringify(value)}`).toBeNull();
      const url = sanitizeUrl(`${ORIGIN}/events/x?utm_source=instagram&utm_campaign=${value}`);
      expect(url).toBe(`${ORIGIN}/events/x?utm_source=instagram`);
    }
  });

  it("never lets an order reference through, in the path or a campaign value", () => {
    expect(sanitizeUrl(`${ORIGIN}/checkout/ord_abc123`)).not.toContain("ord_");
    expect(sanitizeUrl(`${ORIGIN}/x?utm_campaign=ord_abc123`)).not.toContain("ord_");
    expect(sanitizePathname("/anything/ord_zz9/more")).not.toContain("ord_");
  });

  it("replaces ticket codes and people's ids in the path", () => {
    expect(sanitizeUrl(`${ORIGIN}/tickets/7KQM-2HXD`)).toBe(`${ORIGIN}/tickets/[code]`);
    expect(sanitizePathname("/anything/7KQM-2HXD/print")).toBe("/anything/[code]/print");
    expect(sanitizePathname("/members/9f3c")).toBe("/members/[profileId]");
    expect(sanitizePathname("/messages/c0ffee")).toBe("/messages/[conversationId]");
    expect(sanitizePathname("/tickets/received/0b5c2f8e-7d6a-4c1b-9e3f-2a1d4c5b6e7f")).toBe("/tickets/received/[transferId]");
    expect(sanitizePathname("/tickets/accept")).toBe("/tickets/accept");
    expect(sanitizePathname("/messages/blocked")).toBe("/messages/blocked");
    expect(sanitizePathname("/messages")).toBe("/messages");
    expect(sanitizePathname("/events/night-market")).toBe("/events/night-market");
  });

  it("keeps a path a path and strips a referrer's query whatever it is", () => {
    expect(sanitizeUrl("/events/x?utm_source=a&token=b#frag")).toBe("/events/x?utm_source=a");
    expect(sanitizeUrl("https://www.google.com/search?q=sheltuh+tickets&utm_source=a", { campaign: false })).toBe("https://www.google.com/search");
  });

  it("returns nothing for what isn't an http(s) address", () => {
    expect(sanitizeUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeUrl("http://[")).toBe("");
  });
});

describe("/admin is never reported", () => {
  it("excludes /admin and everything beneath it, not look-alikes", () => {
    expect(isExcludedPath("/admin")).toBe(true);
    expect(isExcludedPath("/admin/events/123/edit")).toBe(true);
    expect(isExcludedPath("/administrators")).toBe(false);
    expect(isExcludedPath("/dashboard")).toBe(false);
    expect(isExcludedUrl(`${ORIGIN}/admin/reports?x=1`)).toBe(true);
  });
});

describe("sanitizePostHogEvent", () => {
  const base = {
    event: "$pageview",
    uuid: "u",
    properties: {
      $current_url: `${ORIGIN}/checkout/success?session_id=ord_123&utm_source=instagram#x`,
      $pathname: "/checkout/success",
      $referrer: "https://l.instagram.com/?u=https%3A%2F%2Fsheltuh.com.au%2Fwaitlist%2Fconfirm%23token%3Dsecret",
      $initial_referrer: `${ORIGIN}/invite#token=abc`,
      $initial_current_url: `${ORIGIN}/auth/callback?code=abc`,
      title: "Order ord_999 confirmed",
      utm_source: "instagram",
    },
    $set: { $current_url: `${ORIGIN}/following/unsubscribe#token=t` },
    $set_once: { $initial_referrer: `${ORIGIN}/holder-messages/stop?x=1#token=t`, $initial_utm_source: "instagram" },
  };

  it("cleans every address property and removes order references, leaving the rest", () => {
    const cleaned = sanitizePostHogEvent(base);
    expect(cleaned?.properties).toMatchObject({
      $current_url: `${ORIGIN}/checkout/success?utm_source=instagram`,
      $pathname: "/checkout/success",
      $referrer: "https://l.instagram.com/",
      $initial_referrer: `${ORIGIN}/invite`,
      $initial_current_url: `${ORIGIN}/auth/callback`,
      utm_source: "instagram",
    });
    expect(cleaned?.$set).toEqual({ $current_url: `${ORIGIN}/following/unsubscribe` });
    expect(cleaned?.$set_once).toEqual({ $initial_referrer: `${ORIGIN}/holder-messages/stop`, $initial_utm_source: "instagram" });
    const text = JSON.stringify(cleaned);
    expect(text).not.toContain("ord_");
    expect(text).not.toContain("token");
    expect(text).not.toContain("session_id");
    expect(text).not.toContain("code=");
  });

  it("leaves PostHog's no-referrer marker alone", () => {
    const cleaned = sanitizePostHogEvent({ event: "$pageview", properties: { $referrer: "$direct", $initial_referrer: "$direct", $pathname: "/" } });
    expect(cleaned?.properties).toMatchObject({ $referrer: "$direct", $initial_referrer: "$direct" });
  });

  it("does not change the event it is given", () => {
    const copy = JSON.parse(JSON.stringify(base));
    sanitizePostHogEvent(base);
    expect(base).toEqual(copy);
  });

  it("drops an event from /admin, by its path or its address", () => {
    expect(sanitizePostHogEvent({ event: "x", properties: { $pathname: "/admin/payouts" } })).toBeNull();
    expect(sanitizePostHogEvent({ event: "x", properties: { $current_url: `${ORIGIN}/admin` } })).toBeNull();
    expect(sanitizePostHogEvent(null)).toBeNull();
  });

  it("removes the page title (a member's name can be in it), whatever it is called", () => {
    const cleaned = sanitizePostHogEvent({
      event: "$pageview",
      properties: { title: "Alice Nguyen — Messages — Sheltüh", $title: "Alice", $pathname: "/messages/6f1c2b9e-1111-4222-8333-944455556666" },
    });
    expect(cleaned?.properties).toEqual({ $pathname: "/messages/[conversationId]" });
  });

  it("cleans every address property PostHog adds, by name, including the previous page's", () => {
    const member = "6f1c2b9e-1111-4222-8333-944455556666";
    const cleaned = sanitizePostHogEvent({
      event: "$pageview",
      properties: {
        $pathname: "/",
        $prev_pageview_pathname: `/members/${member}`,
        $prev_pageview_last_pathname: `/messages/${member}`,
        $prev_pageview_url: `${ORIGIN}/members/${member}?x=1#y`,
        $session_entry_pathname: `/members/${member}`,
        $session_entry_url: `${ORIGIN}/members/${member}?near=Fitzroy`,
        $initial_pathname: `/messages/${member}`,
        $some_future_referrer: `${ORIGIN}/members/${member}?x=1`,
        $some_future_url: `${ORIGIN}/checkout/success?session_id=ord_1#t`,
      },
    });
    const text = JSON.stringify(cleaned);
    expect(text).not.toContain(member);
    expect(text).not.toMatch(/ord_|Fitzroy|[?#]x/);
    expect(cleaned?.properties).toMatchObject({
      $prev_pageview_pathname: "/members/[profileId]",
      $prev_pageview_last_pathname: "/messages/[conversationId]",
      $session_entry_pathname: "/members/[profileId]",
      $some_future_url: `${ORIGIN}/checkout/success`,
    });
  });

  it("drops what is known of an /admin page that came before (PostHog remembers it even when the view was dropped)", () => {
    const cleaned = sanitizePostHogEvent({
      event: "$pageview",
      properties: {
        $pathname: "/",
        $prev_pageview_pathname: "/admin/events/9f3c/edit",
        $prev_pageview_duration: 42,
        $prev_pageview_last_scroll: 100,
        $prev_pageview_id: "abc",
        $referrer: "$direct",
      },
    });
    expect(cleaned?.properties).toEqual({ $pathname: "/", $referrer: "$direct" });
  });

  it("leaves out every address property of a visit that began on /admin: entry page, first page and referrer", () => {
    const admin = `${ORIGIN}/admin/events/9f3c/edit?x=1`;
    const props = {
      $pathname: "/events/night-market",
      $current_url: `${ORIGIN}/events/night-market`,
      $session_entry_url: admin,
      $session_entry_pathname: "/admin/events/9f3c/edit",
      $initial_current_url: admin,
      $initial_pathname: "/admin/events/9f3c/edit",
      $initial_referrer: `${ORIGIN}/admin/reports`,
      $referrer: `${ORIGIN}/admin/reports`,
      $session_entry_referrer: `${ORIGIN}/admin`,
      $referring_domain: "sheltuh.com.au",
      $initial_person_info: { r: `${ORIGIN}/admin/reports`, u: admin },
      urls: [admin, `${ORIGIN}/events/x`],
    };
    const cleaned = sanitizePostHogEvent({ event: "$identify", properties: props, $set: { ...props }, $set_once: { ...props } });
    expect(JSON.stringify(cleaned)).not.toMatch(/admin/i);
    expect(cleaned?.properties).toMatchObject({
      $pathname: "/events/night-market",
      $current_url: `${ORIGIN}/events/night-market`,
      // No referrer, as PostHog says when it has none.
      $referrer: "$direct",
      $initial_referrer: "$direct",
      $session_entry_referrer: "$direct",
      $referring_domain: "sheltuh.com.au",
    });
    expect(cleaned?.properties).not.toHaveProperty("$session_entry_url");
    expect(cleaned?.properties).not.toHaveProperty("$initial_pathname");
    expect(cleaned?.properties?.$initial_person_info).toEqual({});
    expect(cleaned?.properties?.urls).toEqual([`${ORIGIN}/events/x`]);
  });

  it("keeps the previous page's duration when it was an ordinary page", () => {
    const cleaned = sanitizePostHogEvent({
      event: "$pageview",
      properties: { $pathname: "/", $prev_pageview_pathname: "/events/night-market", $prev_pageview_duration: 42 },
    });
    expect(cleaned?.properties).toMatchObject({ $prev_pageview_pathname: "/events/night-market", $prev_pageview_duration: 42 });
  });

  it("drops click ids and PostHog's copies of them, in properties, $set and $set_once", () => {
    const cleaned = sanitizePostHogEvent({
      event: "$pageview",
      properties: {
        $pathname: "/",
        gclid: "a",
        fbclid: "b",
        ttclid: "c",
        msclkid: "d",
        mc_cid: "e",
        _kx: "f",
        $session_entry_fbclid: "g",
        $session_entry__kx: "h",
        $initial_gclid: "i",
        $fbc: "fb.1.1.x",
        $fbp: "fb.1.2.y",
        ph_keyword: "alice nguyen tickets",
        utm_source: "instagram",
        $initial_utm_source: "instagram",
      },
      $set: { $fbc: "fb.1.1.x", $initial_fbclid: "j" },
      $set_once: { $initial_gclid: "k", $initial_utm_campaign: "spring", $initial_msclkid: "l" },
    });
    expect(cleaned?.properties).toEqual({ $pathname: "/", utm_source: "instagram", $initial_utm_source: "instagram" });
    expect(cleaned?.$set).toEqual({});
    expect(cleaned?.$set_once).toEqual({ $initial_utm_campaign: "spring" });
  });

  it("drops a crafted campaign value from PostHog's copies of it too, in properties, $set and $set_once", () => {
    const props = {
      $pathname: "/",
      utm_source: "instagram",
      utm_campaign: "someone@example.com",
      utm_content: null,
      $initial_utm_campaign: "someone@example.com",
      $initial_utm_source: "TikTok",
      $session_entry_utm_medium: "6f1c2b9e-1111-4222-8333-944455556666",
      $session_entry_utm_term: "alice nguyen",
    };
    const cleaned = sanitizePostHogEvent({ event: "$identify", properties: props, $set: { ...props }, $set_once: { ...props } });
    const expected = { $pathname: "/", utm_source: "instagram", utm_content: null, $initial_utm_source: "tiktok" };
    expect(cleaned?.properties).toEqual(expected);
    expect(cleaned?.$set).toEqual(expected);
    expect(cleaned?.$set_once).toEqual(expected);
    expect(JSON.stringify(cleaned)).not.toMatch(/example\.com|@|alice|6f1c/i);
  });

  it("still reports organiser dashboard pages", () => {
    const cleaned = sanitizePostHogEvent({ event: "$pageview", properties: { $pathname: "/dashboard/analytics", $current_url: `${ORIGIN}/dashboard/analytics?x=1` } });
    expect(cleaned?.properties?.$current_url).toBe(`${ORIGIN}/dashboard/analytics`);
  });
});

describe("error reports", () => {
  const order = "ord_0123456789abcdef0123456789abcdef";
  const member = "6f1c2b9e-1111-4222-8333-944455556666";

  it("redacts what an error message can carry: addresses' queries, emails, quoted values, ids, tokens and numbers", () => {
    expect(redactErrorMessage("Cannot read properties of undefined (reading 'name')")).toBe(
      "Cannot read properties of undefined (reading '[redacted]')",
    );
    expect(redactErrorMessage(`Unexpected token 'A', "Alice Nguyen" is not valid JSON`)).toBe(
      `Unexpected token '[redacted]', "[redacted]" is not valid JSON`,
    );
    expect(redactErrorMessage(`GET ${ORIGIN}/checkout/success?session_id=${order}#t failed`)).toBe(`GET ${ORIGIN}/checkout/success failed`);
    expect(redactErrorMessage(`fetch ${ORIGIN}/admin/orders/x failed`)).toBe("fetch [address] failed");
    expect(redactErrorMessage(`no ticket for mia@example.com on ${order}`)).toBe("no ticket for [email] on [redacted]");
    expect(redactErrorMessage(`member ${member} missing`)).toBe("member [id] missing");
    expect(redactErrorMessage("bad jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl")).toBe("bad jwt [redacted]");
    expect(redactErrorMessage("call 0412 345 678 or +61412345678")).toBe("call [number] or [number]");
    // An apostrophe isn't a quote, and quotes nested in quotes are covered whole.
    expect(redactErrorMessage("Couldn't find member 'Alice Nguyen'")).toBe("Couldn't find member '[redacted]'");
    expect(redactErrorMessage("'Error' captured as exception with message: 'Couldn't find Alice Nguyen'")).toBe("'[redacted]'");
    expect(redactErrorMessage("it's broken and they're sad")).toBe("it's broken and they're sad");
    expect(redactErrorMessage(`bad body "{"name":"Alice Nguyen","email":"x"}" sent`)).toBe(`bad body "[redacted]" sent`);
    // A quote left open: the rest is treated as quoted.
    expect(redactErrorMessage(`expected "Alice Nguyen to be set`)).toBe(`expected "[redacted]`);
    expect(redactErrorMessage("got 'Alice Nguyen")).toBe("got '[redacted]");
    // Something thrown or rejected that isn't an Error: PostHog writes the value itself into the message.
    expect(redactErrorMessage("Non-Error promise rejection captured with value: Alice Nguyen")).toBe(
      "Non-Error promise rejection captured with value: [redacted]",
    );
    expect(redactErrorMessage("Primitive value captured as exception: Alice Nguyen")).toBe("Primitive value captured as exception: [redacted]");
    expect(redactErrorMessage("ticket 7KQM-2HXD invalid")).toBe("ticket [code] invalid");
    expect(redactErrorMessage("GET /api/profiles/search?q=alice%20nguyen failed")).toBe("GET /api/profiles/search failed");
    expect(redactErrorMessage("GET /admin/orders?x=1 failed")).toBe("GET [address] failed");
    // Numbers are replaced only with 7 or more digits, and never a date.
    expect(redactErrorMessage("got 10 - 20, rows 10 20 30 at 2026-11-18T10:22:33")).toBe("got 10 - 20, rows 10 20 30 at 2026-11-18T10:22:33");
    // Percent-encoding can lengthen an address after the cut: still bounded.
    expect(redactErrorMessage(`https://a/${"€".repeat(1985)} x`).length).toBeLessThanOrEqual(501);
    // A site path after punctuation loses its query too.
    expect(redactErrorMessage("Request failed:/search?near=Fitzroy")).toBe("Request failed:/search");
    expect(redactErrorMessage("url=/api/profiles/search?q=alice,next")).toBe("url=/api/profiles/search");
    // A name in a path segment (not a lower-case route word) is replaced, with or without a query.
    expect(redactErrorMessage("Request failed:/search/by-name/Alice%20Nguyen?view=compact")).toBe("Request failed:/search/by-name/[…]");
    expect(redactErrorMessage(`GET ${ORIGIN}/api/people/Alice failed`)).toBe(`GET ${ORIGIN}/api/people/[…] failed`);
    expect(redactErrorMessage("GET /api/events/here-now/checkout failed")).toBe("GET /api/events/here-now/checkout failed");
    // An escaped quote doesn't end a quotation: an unterminated one is redacted to the end.
    expect(redactErrorMessage('Invalid field "Alice\n\\" Nguyen')).toBe('Invalid field "[redacted]');
    expect(redactErrorMessage('bad JSON "{\\"name\\":\\"Alice\\"}" here')).toBe('bad JSON "[redacted]" here');
    expect(redactErrorMessage('path C:\\temp is fine')).toBe('path C:\\temp is fine');
    // A quoted value with a line break in it.
    expect(redactErrorMessage('Invalid field "name": "Alice\nNguyen"')).toBe('Invalid field "[redacted]"');
    expect(redactErrorMessage("bad value 'Alice\nNguyen' given")).toBe("bad value '[redacted]' given");
    // A cut through an email address drops the partial word.
    expect(redactErrorMessage(`${"x ".repeat(999)}mia@example.com`)).not.toContain("mia@");
    // The error's own wording, chunk names and short numbers stay.
    expect(redactErrorMessage("Loading chunk 123 failed.")).toBe("Loading chunk 123 failed.");
    expect(redactErrorMessage("x".repeat(5000)).length).toBeLessThanOrEqual(501);
  });

  it("rebuilds the exception list from type, message, mechanism and frame locations only", () => {
    const [cleaned] = sanitizeExceptionList([
      {
        type: "TypeError",
        value: `failed for ${order}`,
        module: "secret-module",
        mechanism: { handled: false, synthetic: false, type: "onerror", source: "x", data: { email: "mia@example.com" } },
        stacktrace: {
          type: "raw",
          frames: [
            {
              platform: "web:javascript",
              filename: `${ORIGIN}/checkout/success?session_id=${order}`,
              abs_path: `${ORIGIN}/_next/static/chunks/app.js?dpl=abc#x`,
              function: "Object.load",
              lineno: 10,
              colno: 4,
              in_app: true,
              chunk_id: "app-chunk_1",
              context_line: "const email = 'mia@example.com'",
              pre_context: ["secret"],
              vars: { token: "secret" },
            },
            { platform: "web:javascript", filename: "<anonymous>", function: "evil name with 'quotes'" },
          ],
        },
      },
      "not an exception",
    ]);
    expect(cleaned).toEqual({
      type: "TypeError",
      value: "failed for [redacted]",
      mechanism: { handled: false, synthetic: false, type: "onerror" },
      stacktrace: {
        type: "raw",
        frames: [
          {
            platform: "web:javascript",
            filename: `${ORIGIN}/checkout/success`,
            abs_path: `${ORIGIN}/_next/static/chunks/app.js`,
            function: "Object.load",
            lineno: 10,
            colno: 4,
            in_app: true,
            chunk_id: "app-chunk_1",
          },
          { platform: "web:javascript", filename: "<anonymous>" },
        ],
      },
    });
    expect(sanitizeExceptionList([{ type: "mia@example.com" }])).toEqual([{ type: "Error" }]);
    // Something thrown that isn't an Error (PostHog marks it synthetic): its value is never kept.
    const synthetic = (value: string) => sanitizeExceptionList([{ type: "Error", value, mechanism: { synthetic: true } }])[0].value;
    expect(synthetic("Alice Nguyen")).toBe("[redacted]");
    expect(synthetic("Script error.")).toBe("Script error.");
    expect(synthetic("'Object' captured as exception with keys: code, status")).toBe("'[redacted]' captured as exception with keys: code, status");
    expect(synthetic("Non-Error promise rejection captured with value: Alice")).toBe("Non-Error promise rejection captured with value: [redacted]");
    // An error's name can be anything on an object: only class-shaped names, and never an order reference.
    for (const type of ["Alice", "ord_0123456789abcdef", "TypeErrorX y"]) expect(sanitizeExceptionList([{ type }])[0].type).toBe("Error");
    for (const type of ["TypeError", "ChunkLoadError", "DOMException", "ApiError"]) expect(sanitizeExceptionList([{ type }])[0].type).toBe(type);
    // Frames parsed out of message text (no script address) are dropped, and token-like or spaced function names too.
    const [parsed] = sanitizeExceptionList([
      {
        type: "Error",
        stacktrace: {
          type: "raw",
          frames: [
            { platform: "web:javascript", function: "Alice Nguyen, 12 Smith St ", filename: "/fitzroy" },
            { platform: "web:javascript", function: "cs_test_a1B2c3D4e5F6g7H8_secret", filename: `${ORIGIN}/_next/static/chunks/a.js` },
            { platform: "web:javascript", function: "Alice Nguyen", filename: `${ORIGIN}/_next/static/chunks/a.js` },
            { platform: "web:javascript", function: "async fetchOrder", filename: `${ORIGIN}/_next/static/chunks/a.js` },
          ],
        },
      },
    ]);
    expect(parsed.stacktrace).toEqual({
      type: "raw",
      frames: [
        { platform: "web:javascript", filename: `${ORIGIN}/_next/static/chunks/a.js` },
        { platform: "web:javascript", filename: `${ORIGIN}/_next/static/chunks/a.js` },
        { platform: "web:javascript", function: "async fetchOrder", filename: `${ORIGIN}/_next/static/chunks/a.js` },
      ],
    });
    expect(sanitizeExceptionList("nope")).toEqual([]);
    expect(sanitizeExceptionList(Array.from({ length: 9 }, () => ({ type: "Error" })))).toHaveLength(5);
  });

  it("keeps only the cleaned list and level of an $exception event, and drops one whose stack ran on /admin", () => {
    const event = {
      event: "$exception",
      properties: {
        $pathname: "/events/here-now",
        $current_url: `${ORIGIN}/events/here-now?token=x`,
        $exception_list: [{ type: "Error", value: `oops ${order}` }],
        $exception_level: "error",
        $exception_steps: [{ $message: "typed mia@example.com" }],
        $exception_personURL: "https://eu.posthog.com/person/x",
      },
    };
    const cleaned = sanitizePostHogEvent(event);
    expect(cleaned?.properties).toEqual({
      $pathname: "/events/here-now",
      $current_url: `${ORIGIN}/events/here-now`,
      $exception_list: [{ type: "Error", value: "oops [redacted]" }],
      $exception_level: "error",
    });
    expect(sanitizePostHogEvent({ ...event, properties: { ...event.properties, $exception_level: "<script>" } })?.properties).not.toHaveProperty(
      "$exception_level",
    );
    const fromAdmin = {
      event: "$exception",
      properties: {
        $pathname: "/",
        $exception_list: [{ type: "Error", stacktrace: { type: "raw", frames: [{ filename: `${ORIGIN}/admin/events/1` }] } }],
      },
    };
    expect(sanitizePostHogEvent(fromAdmin)).toBeNull();
    expect(sanitizePostHogEvent({ event: "$exception", properties: { $pathname: "/", $exception_list: "junk" } })).toBeNull();
  });
});

describe("sanitizeVercelEvent", () => {
  it("drops /admin entirely and cleans every other address", () => {
    expect(sanitizeVercelEvent({ type: "pageview", url: `${ORIGIN}/admin/events` })).toBeNull();
    expect(sanitizeVercelEvent({ type: "vital", url: `${ORIGIN}/dashboard`, route: "/admin/[x]" })).toBeNull();
    expect(sanitizeVercelEvent({ type: "pageview", url: `${ORIGIN}/checkout/success?session_id=ord_1&utm_source=x#t` })).toEqual({
      type: "pageview",
      url: `${ORIGIN}/checkout/success?utm_source=x`,
    });
    expect(sanitizeVercelEvent({ type: "vital", url: `${ORIGIN}/events/a?q=1`, route: "/events/[slug]" })).toEqual({
      type: "vital",
      url: `${ORIGIN}/events/a`,
      route: "/events/[slug]",
    });
  });

  it("sends nothing for a visitor who opted out", () => {
    expect(sanitizeVercelEvent({ type: "pageview", url: `${ORIGIN}/` }, true)).toBeNull();
  });
});

describe("browserOptsOut", () => {
  it("is on for Do Not Track (1 or yes) and Global Privacy Control", () => {
    expect(browserOptsOut({ doNotTrack: "1" })).toBe(true);
    expect(browserOptsOut({ doNotTrack: "yes" })).toBe(true);
    expect(browserOptsOut({ msDoNotTrack: "1" })).toBe(true);
    expect(browserOptsOut({ doNotTrack: null }, "1")).toBe(true);
    expect(browserOptsOut({ globalPrivacyControl: true })).toBe(true);
  });

  it("is off otherwise", () => {
    expect(browserOptsOut({ doNotTrack: "0", globalPrivacyControl: false })).toBe(false);
    expect(browserOptsOut({ doNotTrack: null })).toBe(false);
    expect(browserOptsOut(undefined)).toBe(false);
  });
});
