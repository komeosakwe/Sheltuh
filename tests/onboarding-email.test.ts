import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeBookingFee } from "@/lib/fees";
import type { EmailMessage } from "@/lib/server/email";
import { KIT } from "@/lib/server/email-kit";
import { displayHeading, emailFooter, emailFooterText, heroImage, numberedSteps, WORDMARK_CID } from "@/lib/server/email-layout";
import { SANS, TICKET_EMAIL_FONTS } from "@/lib/server/email-ticket-layout";
import { buildMemberWelcomeEmail, buildOrganiserNextStepsEmail, buildOrganiserWelcomeEmail } from "@/lib/server/onboarding-email";

const site = "https://sheltuh.test";
const FONT_STACK = "'Instrument Sans',Arial,Helvetica,sans-serif";
const hostile = `<img src=x onerror=alert(1)> & "Sam"`;

const all: Record<string, (firstName?: string | null) => EmailMessage> = {
  member: (firstName) => buildMemberWelcomeEmail({ to: "a@example.com", firstName, siteUrl: site }),
  organiserApproved: (firstName) => buildOrganiserWelcomeEmail({ to: "a@example.com", firstName, status: "approved", siteUrl: site }),
  organiserPending: (firstName) => buildOrganiserWelcomeEmail({ to: "a@example.com", firstName, status: "pending", siteUrl: site }),
  nextSteps: (firstName) => buildOrganiserNextStepsEmail({ to: "a@example.com", firstName, siteUrl: site }),
};

/** Every route the emails link to must be a page in app/ (route groups, "(account)", and their "(list)" included). */
function routeExists(url: string): boolean {
  const segments = new URL(url).pathname.split("/").filter(Boolean);
  const find = (dir: string, rest: string[]): boolean => {
    if (!existsSync(dir)) return false;
    if (rest.length === 0 && existsSync(path.join(dir, "page.tsx"))) return true;
    const groups = readdirSync(dir).filter((d) => /^\(.+\)$/.test(d));
    if (groups.some((g) => find(path.join(dir, g), rest))) return true;
    return rest.length > 0 && find(path.join(dir, rest[0]), rest.slice(1));
  };
  return find(path.join(process.cwd(), "app"), segments);
}

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

// The welcome and onboarding emails on the Front page layout (lib/server/email-kit.ts). The organiser emails
// (A1 pending welcome, A2 approved welcome, A3 next steps) are covered word for word in
// tests/server/organiser-emails.test.ts; this file holds the invariants every one of them keeps.

/** The greeting word each email uses: Latte's A1 / A2 say "Hi", A3 and the member welcome "Hey". */
const GREETING: Record<string, "Hi" | "Hey"> = { member: "Hey", organiserApproved: "Hi", organiserPending: "Hi", nextSteps: "Hey" };

describe("subjects, headings and copy", () => {
  it("member welcome: the Come as you are band, label, Bootzy headline, the name in the summary, lead, three numbered steps, one button", () => {
    const e = all.member("Sam");
    expect(e.subject).toBe("Welcome to Sheltüh — find your people");
    expect(e.html).toContain(`<img class="kim" src="${site}/email/display/band-come-as-u-are.png"`);
    expect(e.html).toContain(">Welcome</p>");
    expect(e.html).toContain('alt="Find your place. Find your people."');
    expect(e.html).toContain(">Welcome to Sheltüh, Sam.</p>");
    expect(e.html).toContain("You’re in. Here’s how to make the most of it.");
    for (const step of ["Find events near you", "Follow hosts", "Bring friends"]) expect(e.html).toContain(step);
    for (const n of ["01", "02", "03"]) expect(e.html).toContain(`>${n}</td>`);
    expect(e.text).toContain(`Discover events: ${site}/events`);
    // A new account has no order: no View order, and nothing about buying a ticket; hosts, never organisers.
    for (const body of [e.html, e.text]) {
      expect(body).not.toContain("View order");
      expect(body).not.toContain("because you bought a ticket");
      expect(body).not.toMatch(/organiser/i);
    }
    expect(e.html).toContain("You’re getting this email because you created a Sheltüh account.");
    expect(e.text).toContain("You’re getting this email because you created a Sheltüh account.");
  });

  it("organiser welcome: A1 while the application waits, A2 once approved (Latte's subjects and preview text)", () => {
    const approved = all.organiserApproved("Sam");
    const pending = all.organiserPending("Sam");
    expect(pending.subject).toBe("We’ve got your application");
    expect(pending.html).toContain("A person on our team will review it within 2 business days.");
    expect(pending.html).toContain("View your application");
    expect(pending.html).toContain("We review your application");
    expect(pending.html).not.toContain("Introduce yourself");
    expect(approved.subject).toBe("You’re in. Let’s get your first event live");
    expect(approved.html).toContain('alt="You make the space."');
    expect(approved.html).toContain(">Bring your people together.</p>");
    expect(approved.html).toContain("Open organiser dashboard");
    expect(approved.html).toContain("Introduce yourself");
    expect(approved.html).not.toContain("Thanks for applying");
  });

  it("organiser next steps (A3): five sections, the fee from describeBookingFee, links to real pages", () => {
    const e = all.nextSteps("Sam");
    expect(e.subject).toBe("Before you publish: a few things to know");
    expect(e.html).toContain("A few things to know.");
    expect(e.html).toContain(`(${describeBookingFee()})`);
    expect(e.text).toContain(`(${describeBookingFee()})`);
    for (const n of ["01", "02", "03", "04", "05"]) expect(e.html).toContain(`>${n}</td>`);
    expect(hrefs(e.html).filter((h) => h.startsWith(site))).toEqual(
      expect.arrayContaining(["/terms", "/purchase-terms", "/refunds", "/dashboard/payouts", "/privacy", "/dashboard"].map((p) => site + p)),
    );
    expect(e.html).toContain("You’re getting this email because your organiser profile was approved.");
  });
});

/** The organiser emails (Latte's hero layout); the member welcome is Figma 1125's (its own tests above and below). */
const organiserEmails = Object.entries(all).filter(([name]) => name !== "member");

describe("names", () => {
  it("member welcome: the name in the heading, or none for a missing, null or blank name", () => {
    for (const first of [undefined, null, "", "   "]) {
      const e = all.member(first);
      expect(e.html).toContain(">Welcome to Sheltüh.</p>");
      expect(e.text).toContain("\nWelcome to Sheltüh.\n");
    }
    const hostileOne = all.member(hostile);
    expect(hostileOne.html).not.toContain("<img src=x");
    expect(hostileOne.html).toContain("Welcome to Sheltüh, &#60;img src=x onerror=alert(1)&#62; &#38; &#34;Sam&#34;.");
    expect(hostileOne.subject).not.toContain("Sam");
  });

  it("falls back to '{Hi|Hey} there,' for a missing, null or blank name", () => {
    for (const [name, build] of organiserEmails) {
      for (const first of [undefined, null, "", "   "]) {
        const e = build(first);
        expect(e.html).toContain(`${GREETING[name]} there,`);
        expect(e.text).toContain(`${GREETING[name]} there,`);
      }
    }
  });

  it("escapes a hostile name in the HTML and keeps it out of the subject", () => {
    for (const [name, build] of organiserEmails) {
      const e = build(hostile);
      expect(e.html).not.toContain("<img src=x");
      expect(e.html).toContain(`${GREETING[name]} &#60;img src=x onerror=alert(1)&#62; &#38; &#34;Sam&#34;,`);
      expect(e.subject).not.toContain("Sam");
    }
  });
});

describe("links and plain text", () => {
  it.each(Object.entries(all))("%s: every link is absolute https, on the site, and a real page; the text has them all", (_name, build) => {
    const e = build("Sam");
    const links = hrefs(e.html).filter((h) => !h.startsWith("mailto:"));
    expect(links.length).toBeGreaterThan(1);
    for (const href of links) {
      expect(href.startsWith("https://")).toBe(true);
      expect(href.startsWith(site)).toBe(true);
      expect(routeExists(href), href).toBe(true);
      expect(e.text).toContain(href);
    }
    expect(hrefs(e.html)).toContain("mailto:support@sheltuh.com.au");
    expect(e.text).toContain("support@sheltuh.com.au");
    expect(e.text).toContain("Sheltüh · Naarm / Melbourne");
    expect(e.text).toContain(`${site}/privacy`);
    expect(e.text).toMatch(/You’re (receiving this|getting this email) because/);
  });

  it("support is in the footer of the HTML; the plain text's help line follows the tone (customer for the member welcome, organiser otherwise)", () => {
    for (const [name, build] of Object.entries(all)) {
      const e = build("Sam");
      const [line, other] = name === "member" ? ["Need a hand?", "Need help?"] : ["Need help?", "Need a hand?"];
      expect(e.html, name).toContain('<a href="mailto:support@sheltuh.com.au" style="color:#000000;text-decoration:underline;text-underline-offset:3px">support@sheltuh.com.au</a>');
      expect(e.html, name).not.toContain(line);
      expect(e.text, name).toContain(`${line} support@sheltuh.com.au`);
      expect(`${e.html}${e.text}`, name).not.toContain(other);
    }
  });

  it("the buttons go to /events and /dashboard", () => {
    expect(hrefs(all.member().html)).toContain(`${site}/events`);
    expect(hrefs(all.organiserApproved().html)).toContain(`${site}/dashboard`);
    expect(hrefs(all.nextSteps().html)).toContain(`${site}/dashboard`);
  });
});

describe("layout rules (the Front page layout)", () => {
  it("member: one orange call to action with a black label, orange mono step numbers (28px), one h1 (the Bootzy image)", () => {
    const { html } = all.member("Sam");
    expect(html.match(/<td align="center" bgcolor="#ff4800"/g)).toHaveLength(1);
    expect(html).toMatch(/<td align="center" bgcolor="#ff4800"[^>]*><a [^>]*style="[^"]*color:#000000/);
    expect(html.match(/<h1 /g)).toHaveLength(1);
    expect(html).toMatch(/<h1 style="margin:0"><img class="kdi kd391" src="https:\/\/sheltuh\.test\/email\/display\/find-your-place\.png" width="391" height="102" alt="Find your place\. Find your people\."/);
    expect(html).toMatch(/font-size:28px;line-height:32px;font-weight:500;color:#ff4800">01<\/td>/);
    const allowed = new Set<string>(Object.values(KIT));
    for (const m of html.matchAll(/(?:bgcolor="|color:\s*|solid\s+)(#[0-9a-f]{3,8}\b)/gi)) expect(allowed).toContain(m[1].toLowerCase());
  });

  it.each(organiserEmails)("%s: one orange call to action with a black label; orange text only as the 28px step numbers", (_name, build) => {
    const { html } = build("Sam");
    expect(html.match(/<td align="center" bgcolor="#ff4800"/g)).toHaveLength(1);
    expect(html).toMatch(/<td align="center" bgcolor="#ff4800"[^>]*><a class="kbp" href="[^"]*" style="[^"]*color:#000000/);
    const steps = html.match(/>0\d<\/td>/g)?.length ?? 0;
    expect(steps).toBeGreaterThan(0);
    expect(html.match(/(?<![-\w])color:\s*#ff4800/g)).toHaveLength(steps);
    expect(html).toMatch(/font-size:28px;line-height:32px;font-weight:500;color:#ff4800">01<\/td>/);
    const allowed = new Set<string>(Object.values(KIT));
    for (const m of html.matchAll(/(?:bgcolor="|color:\s*|solid\s+)(#[0-9a-f]{3,8}\b)/gi)) expect(allowed).toContain(m[1].toLowerCase());
  });

  it.each(Object.entries(all))("%s: Instrument Sans on every text element, self-hosted on https, never a third-party font host", (_name, build) => {
    const e = build("Sam");
    expect(SANS).toBe(FONT_STACK);
    for (const tag of ["h1", "h2", "p"]) {
      for (const m of e.html.matchAll(new RegExp(`<${tag} [^>]*style="([^"]*)">(<img [^>]*style="([^"]*)")?`, "g"))) {
        // The h1 holds the Bootzy image: its alt text (shown with images off) carries the font.
        const style = m[2] ? m[3] : m[1];
        expect(style, `${tag}: ${style}`).toMatch(/font-family:'(Instrument Sans|IBM Plex Mono)'/);
      }
    }
    expect(e.html).toContain(`url('${site}${TICKET_EMAIL_FONTS.sans}') format('woff2')`);
    expect(e.html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|@import|nunito/i);
    expect(e.html).toContain("font-family:Arial,sans-serif!important"); // Outlook pinned
  });

  it.each(organiserEmails)("%s: one h1 (the Bootzy headline image, sized for Outlook); body 17/26 (-0.085px)", (_name, build) => {
    const { html } = build("Sam");
    expect(html.match(/<h1 /g)).toHaveLength(1);
    expect(html).toMatch(/<h1 style="margin:0"><img class="kdi kd\d+" src="https:\/\/sheltuh\.test\/email\/display\/[a-z-]+\.png" width="\d+" height="\d+" alt="[^"]+"/);
    expect(html).toContain("font-size:17px;line-height:26px;font-weight:400;color:#000000;letter-spacing:-0.085px");
  });

  it.each(Object.entries(all))("%s: wordmark inline at the top and in the footer, no footer banner, privacy link", (_name, build) => {
    const e = build("Sam");
    expect(e.html.split(`<img src="cid:${WORDMARK_CID}"`)).toHaveLength(3);
    expect(e.inlineImages?.map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(e.html).not.toContain("/brand/sheltuh-email-footer.png");
    expect(e.html).toContain(`href="${site}/privacy"`);
    expect(existsSync(path.join(process.cwd(), "public", TICKET_EMAIL_FONTS.sans))).toBe(true);
  });

  it("no @font-face on a non-https site", () => {
    const e = buildMemberWelcomeEmail({ to: "a@example.com", siteUrl: "http://localhost:3000" });
    expect(e.html).not.toContain("@font-face");
  });
});

// The older layout's helpers (lib/server/email-layout.ts): no email renders with them any more (every one is on lib/server/email-kit.ts), but they stay exported and tested until that file is retired.
describe("helpers", () => {
  it("heroImage accepts only https and carries a size and alt", () => {
    expect(() => heroImage({ src: "http://x.test/a.jpg", alt: "A", width: 600, height: 300 })).toThrow();
    const html = heroImage({ src: "https://x.test/a.jpg", alt: 'A "b"', width: 600, height: 300 });
    expect(html).toContain('width="600" height="300" alt="A &#34;b&#34;"');
  });

  it("displayHeading escapes its lines; numberedSteps escapes and numbers in real text", () => {
    expect(displayHeading(["<b>", "x"])).toContain("&#60;b&#62;<br>x");
    const html = numberedSteps([{ title: "<t>", description: "&d", link: { label: "L", href: "https://x.test/?a=1&b=2" } }]);
    expect(html).toContain(">01</td>");
    expect(html).toContain("&#60;t&#62;");
    expect(html).toContain("&#38;d");
    expect(html).toContain('href="https://x.test/?a=1&#38;b=2"');
  });

  it("emailFooter and emailFooterText carry the support line, reason, privacy link and city", () => {
    const html = emailFooter({ reason: "Because <x>.", siteUrl: site });
    expect(html).toContain("Because &#60;x&#62;.");
    expect(html).toContain("Sheltüh &middot; Melbourne");
    const text = emailFooterText({ reason: "Because.", siteUrl: site });
    expect(text).toContain("Because.");
    expect(text).toContain(`${site}/privacy`);
  });
});
