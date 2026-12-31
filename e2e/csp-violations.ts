import type { Page } from "@playwright/test";

/** One `securitypolicyviolation` event, as a page reports it. */
export interface Violation {
  directive: string;
  blocked: string;
  /** "enforce" (blocked) or "report" (Report-Only: logged, nothing blocked). */
  disposition: string;
  sample: string;
}

/**
 * Every Content Security Policy violation a page reports, for e2e/checkout-csp.spec.ts and
 * e2e/signed-in-csp.spec.ts: its securitypolicyviolation events (which carry over a client-side
 * navigation, as the policy does), and the browser's own log lines ("Refused to …"). Call it before
 * the page's first navigation.
 */
export async function watchViolations(page: Page) {
  await page.addInitScript(() => {
    const list: Violation[] = [];
    (window as unknown as { __cspViolations: Violation[] }).__cspViolations = list;
    document.addEventListener(
      "securitypolicyviolation",
      (event) => {
        list.push({
          directive: event.effectiveDirective,
          blocked: event.blockedURI,
          disposition: event.disposition,
          sample: event.sample,
        });
      },
      true,
    );
  });
  const logged: string[] = [];
  const isViolation = (text: string) =>
    /Refused to /i.test(text) || (/Content Security Policy/i.test(text) && /refused|violat/i.test(text));
  // The browser logs a violation itself (not through console.*): read Chromium's log directly.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Log.enable");
  cdp.on("Log.entryAdded", ({ entry }) => {
    if (isViolation(entry.text)) logged.push(entry.text);
  });
  page.on("console", (message) => {
    const text = message.text();
    if (isViolation(text)) logged.push(text);
  });
  return {
    logged,
    events: () =>
      page.evaluate(() => (window as unknown as { __cspViolations?: Violation[] }).__cspViolations ?? []),
  };
}
