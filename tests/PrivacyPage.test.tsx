// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import { HOST_REPLY_DAYS, SALES_RECORDS_KEPT } from "@/lib/account-deletion";
import { DETAILS_VISIBLE_MONTHS } from "@/lib/buyer-details";
import { ACCOUNT_DELETION_LOG_DAYS, ACCOUNT_INVITE_DAYS, RESOLVED_REPORT_YEARS, USERNAME_HOLD_DAYS } from "@/lib/retention";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("/privacy — header", () => {
  it("carries no draft badge or lawyer-review notice", () => {
    render(<PrivacyPage />);
    expect(screen.queryByText("Draft")).toBeNull();
    expect(screen.queryByText(/plain-language draft/)).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });
});

describe("/privacy — Who's Going", () => {
  it("is linkable as #whos-going and matches the consent copy", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Who’s Going" }).closest("section");
    if (!section) throw new Error("Who's Going section not rendered");
    expect(section).toHaveAttribute("id", "whos-going");
    // Honest: the same name on every event means members can see which ones you've joined.
    expect(section).not.toHaveTextContent("the other events you’ve added yourself to");
    expect(section).toHaveTextContent("It’s the same on every event you add yourself to");
    expect(section).toHaveTextContent("can see which of those events you’ve joined");
    expect(section).toHaveTextContent("add yourself to other events in one tap");
    expect(section).toHaveTextContent("delete your Who’s Going profile to leave every event at once");
    expect(within(section).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
  });
});

describe("/privacy — Messages", () => {
  it("is linkable as #messages and states who can message you, silence of declines and blocks, and retention", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Messages" }).closest("section");
    if (!section) throw new Error("Messages section not rendered");
    expect(section).toHaveAttribute("id", "messages");
    expect(section).toHaveTextContent("First contact is a single message request, without links.");
    expect(section).toHaveTextContent("never your email address");
    expect(section).toHaveTextContent(
      "If you decline a request, we won’t notify the sender, but they won’t be able to message you again.",
    );
    expect(section).toHaveTextContent(
      "If you block someone, we won’t notify them, but they’ll no longer see your conversation or be able to message you",
    );
    expect(section).toHaveTextContent("Conversations and their messages are deleted 12 months after the last message.");
    expect(section).toHaveTextContent("Reports are kept for 2 years after they’re resolved, then deleted.");
    expect(section).toHaveTextContent("Deleting your Who’s Going profile deletes your conversations straight away, for both of you.");
    // The Who's Going section points here.
    const whosGoing = screen.getByRole("heading", { name: "Who’s Going" }).closest("section");
    if (!whosGoing) throw new Error("Who's Going section not rendered");
    expect(within(whosGoing).getByRole("link", { name: "Messages" })).toHaveAttribute("href", "#messages");
  });
});

// Owner round of 24 Oct 2026 (D6): near-you search. The precise position stays in the browser; only the suburb is kept.
describe("/privacy — Your location", () => {
  it("is linkable as #location and matches what the search bar does", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Your location" }).closest("section");
    if (!section) throw new Error("Your location section not rendered");
    expect(section).toHaveAttribute("id", "location");
    expect(section).toHaveTextContent("your browser asks you first");
    expect(section).toHaveTextContent("used only in your browser, to find the nearest suburb we know, and is then thrown away");
    expect(section).toHaveTextContent("It isn’t sent to us, stored, or put in a web address.");
    expect(section).toHaveTextContent("The map asks the same way: when you open it with no suburb saved, and when you press “Near me”.");
    expect(section).toHaveTextContent("if you say no it doesn’t ask again on the map until your next browser session");
    expect(section).toHaveTextContent("only the suburb’s name is kept");
    expect(section).toHaveTextContent("a place you pick is remembered straight away");
    expect(section).toHaveTextContent("/search?near=Fitzroy");
    expect(section).toHaveTextContent("hosting provider’s request logs");
    expect(section).toHaveTextContent("isn’t saved in our database, isn’t linked to your account, and isn’t sent with our event searches");
    expect(section).toHaveTextContent(
      "Sheltüh doesn’t use your IP address to work out where you are for search, the map or results. Our usage analytics tools may estimate a country or city from it",
    );
    expect(within(section).getByRole("link", { name: "Usage analytics" })).toHaveAttribute("href", "#analytics");
    expect(section).toHaveTextContent("“All of Australia”");
    expect(section).toHaveTextContent("or search with the location left empty");
    // The address with the suburb in it also lives on in the browser's history.
    expect(section).toHaveTextContent("Search results pages you’ve visited, suburb and all, stay in your browser’s history until you clear it there.");
  });
});

// Google and Apple sign-in (docs/architecture.md, "Sign in with Google and Apple"): what each shares, what we use, linking.
describe("/privacy — Signing in with Google or Apple", () => {
  it("is linkable as #google-apple and says what each provider shares and what we use", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Signing in with Google or Apple" }).closest("section");
    if (!section) throw new Error("Google/Apple section not rendered");
    expect(section).toHaveAttribute("id", "google-apple");
    // It's off until the owner turns it on, so the policy mustn't say it's available.
    expect(section).toHaveTextContent("If we offer sign-in with Google or Apple, you can use it to create an account or sign in");
    expect(section).not.toHaveTextContent("You can create an account or sign in with Google or Apple");
    expect(section).toHaveTextContent(
      "Google: your name, email address, the web address of your profile photo, and your Google account ID.",
    );
    expect(section).toHaveTextContent("Apple: your email address (your real one, or a private relay address if you choose Hide My Email), an Apple account ID");
    // Supabase Auth asks Apple for the name scope; Apple sends it on the first authorisation only.
    expect(section).toHaveTextContent("if you let Apple share it, your name. Apple only sends your name the first time.");
    expect(section).toHaveTextContent("We use only the email address and the account ID");
    expect(section).toHaveTextContent("we don’t use them or show them to anyone");
  });

  it("explains automatic linking, Hide My Email and the providers' own policies", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Signing in with Google or Apple" }).closest("section");
    if (!section) throw new Error("Google/Apple section not rendered");
    expect(section).toHaveTextContent("is verified and already belongs to a Sheltüh account");
    expect(section).toHaveTextContent("the two are linked automatically, and your password keeps working");
    expect(section).toHaveTextContent("anyone who can sign in to that Google or Apple account can sign in to your Sheltüh account");
    expect(section).toHaveTextContent("@privaterelay.appleid.com");
    expect(section).toHaveTextContent("so you’ll have a separate Sheltüh account");
    expect(section).toHaveTextContent("for Who’s Going, book tickets with it");
    expect(section).toHaveTextContent("Google’s and Apple’s own privacy policies apply to what you give them.");
    expect(section).toHaveTextContent("Signing out of Sheltüh doesn’t sign you out of Google or Apple.");
  });

  it("is pointed to from What we collect, and sign-in is listed among our service providers", () => {
    render(<PrivacyPage />);
    const collect = screen.getByRole("heading", { name: "What we collect" }).closest("section");
    if (!collect) throw new Error("What we collect section not rendered");
    expect(collect).toHaveTextContent("if we offer sign-in with Google or Apple and you use it, what they share with us");
    expect(within(collect).getByRole("link", { name: "Signing in with Google or Apple" })).toHaveAttribute(
      "href",
      "#google-apple",
    );
    const sharing = screen.getByRole("heading", { name: "Who we share it with" }).closest("section");
    expect(sharing).toHaveTextContent("for hosting, sign-in, our database (located in Sydney)");
  });
});

describe("/privacy — Payments", () => {
  it("says Stripe's script runs on the payment page, even without paying, and collects fraud-prevention signals", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Payments" }).closest("section");
    if (!section) throw new Error("Payments section not rendered");
    expect(section).toHaveTextContent("Card payments are handled by Stripe. We never see or store your card number.");
    expect(section).toHaveTextContent("Stripe’s script loads on our payment page, including when you open it and don’t pay");
    expect(section).toHaveTextContent("collects information about your device and how the page is used, to help prevent fraud");
    expect(section).toHaveTextContent("Stripe’s privacy policy covers that too.");
  });
});

describe("/privacy — What organisers see", () => {
  it("is linkable as #organiser-orders and says what is shared, for how long, the limits and how to stop it", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "What organisers see" }).closest("section");
    if (!section) throw new Error("Organiser orders section not rendered");
    expect(section).toHaveAttribute("id", "organiser-orders");
    expect(section).toHaveTextContent("Checkout tells you that your name and email are shared with the organiser");
    expect(section).toHaveTextContent("Your name and email address, the tickets you bought, what you paid and when.");
    expect(section).toHaveTextContent(`for ${DETAILS_VISIBLE_MONTHS} months after the event ends`);
    expect(section).toHaveTextContent("for 12 months after the event ends");
    expect(section).toHaveTextContent("Files they exported are theirs, and we can’t take them back.");
    expect(section).toHaveTextContent("Organisers may use these details only for that event.");
    expect(section).toHaveTextContent("Your card details. Stripe handles those.");
    expect(section).toHaveTextContent("Who’s Going only ever shows display names.");
    expect(section).toHaveTextContent("Orders placed before this change.");
    // Organiser messages to ticket holders, with the way out.
    expect(section).toHaveTextContent("Organisers can also email the people holding tickets to their events through Sheltüh.");
    expect(section).toHaveTextContent("link to stop messages from that organiser");
    expect(within(section).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
  });

  it("is pointed to from What we collect and Who we share it with, which no longer leave it at 'orders'", () => {
    render(<PrivacyPage />);
    for (const title of ["What we collect", "Who we share it with"]) {
      const section = screen.getByRole("heading", { name: title }).closest("section");
      if (!section) throw new Error(`${title} not rendered`);
      expect(within(section).getByRole("link", { name: "What organisers see" })).toHaveAttribute("href", "#organiser-orders");
    }
    expect(screen.getByRole("heading", { name: "What we collect" }).closest("section")).toHaveTextContent(
      "The name and email address you enter at checkout",
    );
  });
});

// Owner decision: usage analytics (PostHog, plus Vercel Web Analytics and Speed Insights).
describe("/privacy — Usage analytics", () => {
  it("is linkable as #analytics and says what is measured, what isn't, where it is kept and how to opt out", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Usage analytics" }).closest("section");
    if (!section) throw new Error("Usage analytics section not rendered");
    expect(section).toHaveAttribute("id", "analytics");
    expect(section).toHaveTextContent("PostHog");
    expect(section).toHaveTextContent("Vercel Web Analytics and Speed Insights");
    expect(section).toHaveTextContent("linked to a random account ID, not your name, email address or phone number");
    expect(section).toHaveTextContent("It doesn’t record your screen, what you type or the words you search for, and it sets no cookies");
    expect(section).toHaveTextContent("never an order number or ticket code");
    expect(section).toHaveTextContent("your cookies and the page you came from aren’t passed on");
    // IP address and user agent: what they are used for, and that PostHog doesn't keep the address.
    expect(section).toHaveTextContent("both tools receive your IP address and your browser’s user agent");
    expect(section).toHaveTextContent("estimate where you are, at country or city level");
    expect(section).toHaveTextContent("PostHog is set not to keep your IP address");
    expect(section).toHaveTextContent("links with a private code or token in them are never recorded");
    // The region is the owner's to set before go-live (app/privacy/page.tsx comment, docs/DEPLOYMENT.md).
    expect(section).toHaveTextContent("The data is kept by PostHog in the European Union.");
    expect(section).toHaveTextContent("We don’t use this for advertising, we don’t sell it, and it isn’t shared with ad networks.");
    expect(section).toHaveTextContent("Pages for Sheltüh’s own administrators aren’t measured.");
    expect(section).toHaveTextContent("utm_source=instagram");
    expect(section).toHaveTextContent("turn on Do Not Track or Global Privacy Control in your browser");
    expect(within(section).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
  });

  it("is listed among the service providers", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("heading", { name: "Who we share it with" }).closest("section")).toHaveTextContent(
      "payments, usage analytics, error reports, sending email and sorting our sales emails",
    );
  });
});

// The app's door scanner (mobile/, checked line by line in app/privacy/page.tsx's comment).
describe("/privacy — Door check-in in the app", () => {
  it("is linkable as #door-app and says what's collected, what stays on the phone and what isn't used", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Door check-in in the app" }).closest("section");
    if (!section) throw new Error("Door check-in section not rendered");
    expect(section).toHaveAttribute("id", "door-app");
    // The door is part of the Sheltüh app: there's no separate door app.
    expect(section).not.toHaveTextContent("Door app");
    expect(section).toHaveTextContent("keeps you signed in on the phone, encrypted, until you sign out");
    expect(section).toHaveTextContent("only to read ticket QR codes, on the phone. Nothing is recorded");
    expect(section).toHaveTextContent("You can leave camera access off and type codes instead.");
    expect(section).toHaveTextContent("your reasons when you undo a check-in, and which account checked each ticket in, and when");
    expect(section).toHaveTextContent("A code that isn’t one of the organiser’s tickets is checked, then not kept.");
    expect(section).toHaveTextContent("It’s deleted 25 months after the event ends.");
    expect(section).toHaveTextContent(
      "24 hours after Sheltüh has answered for a code (or the next time Door check-in is opened after that), only its last 4 characters are kept.",
    );
    // A session ended elsewhere doesn't wipe the phone (mobile/src/door/sign-out.ts).
    expect(section).toHaveTextContent("stays there, encrypted, until you sign out in the app, another account opens Door check-in on it, or you delete the app");
    expect(section).toHaveTextContent("Signing out in the app deletes all of it.");
    expect(section).toHaveTextContent("the app asks only sheltuh.com.au");
    expect(section).toHaveTextContent("sends Google diagnostic data");
    // The rest of the app does use a location and photos, so the section can't say the app never does.
    expect(section).toHaveTextContent("Door check-in doesn’t use your location, contacts, photos or microphone");
    expect(section).toHaveTextContent("your location is used only if you ask for it, to centre the map or find events near you, and it isn’t sent to us");
    expect(section).toHaveTextContent("never your name or email");
    const collect = screen.getByRole("heading", { name: "What we collect" }).closest("section");
    if (!collect) throw new Error("What we collect not rendered");
    expect(within(collect).getByRole("link", { name: "Door check-in in the app" })).toHaveAttribute("href", "#door-app");
  });
});

describe("/privacy — Error reports", () => {
  it("is linkable as #error-reports, names Sentry and where the reports are kept, and says what's left out", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Error reports" }).closest("section");
    if (!section) throw new Error("Error reports section not rendered");
    expect(section).toHaveAttribute("id", "error-reports");
    expect(section).toHaveTextContent("we send a report to Sentry");
    expect(section).toHaveTextContent("It doesn’t record your screen or what you type.");
    expect(section).toHaveTextContent("we take out cookies, web address parameters, and the email addresses, codes and order numbers we can recognise");
    // The project's "Prevent Storing of IP Addresses" and region (docs/DEPLOYMENT.md, "Error tracking (Sentry)").
    expect(section).toHaveTextContent("is set not to keep it");
    expect(section).toHaveTextContent("stored in Germany");
    // The browser's Sentry doesn't follow the analytics opt-out (instrumentation-client.ts).
    expect(section).toHaveTextContent("opting out of usage analytics doesn’t turn them off");
  });
});

describe("/privacy — Sales contacts", () => {
  it("is linkable as #sales-contacts, pointed to from our providers, and says what we keep and what Claude reads", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Sales contacts" }).closest("section");
    if (!section) throw new Error("Sales contacts section not rendered");
    expect(section).toHaveAttribute("id", "sales-contacts");
    expect(section).toHaveTextContent("your name, business, contact details, our notes (such as the kind of events you run and what working together could be worth), and a short history of when we were in touch and what you said");
    expect(section).toHaveTextContent("how many tickets you’ve sold. That never includes who bought them.");
    expect(section).toHaveTextContent("We use Claude, an AI service made by Anthropic, to sort those emails.");
    expect(section).toHaveTextContent("reads your replies, and the subject and opening lines of emails we send");
    expect(section).toHaveTextContent("stores this in the United States and may process it in other countries");
    expect(section).toHaveTextContent("We never use this for tickets, orders or messages on Sheltüh. If you ask us to stop, we stop.");
    expect(section).toHaveTextContent(
      "If we delete your details, we keep only a scrambled copy of your email address, or of your phone number if that’s all we had, so we don’t contact you again.",
    );
    const sharing = screen.getByRole("heading", { name: "Who we share it with" }).closest("section");
    if (!sharing) throw new Error("Sharing section not rendered");
    expect(sharing).toHaveTextContent("error reports, sending email and sorting our sales emails.");
    expect(within(sharing).getByRole("link", { name: "sales emails" })).toHaveAttribute("href", "#sales-contacts");
  });
});

describe("/privacy — Marketing email", () => {
  it("needs agreement, except for work emails to publicly listed business addresses, and always has a way out", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Marketing email" }).closest("section");
    if (!section) throw new Error("Marketing email section not rendered");
    expect(section).toHaveTextContent("We’ll only send you marketing email if you’ve agreed to it.");
    expect(section).toHaveTextContent(
      "we may email a publicly listed business address about hosting, venues, sponsoring or funding, where it relates to that person’s work",
    );
    expect(section).toHaveTextContent("Every message will have a way to opt out.");
  });
});

describe("/privacy — changing your name or leaving Who's Going", () => {
  it("links the name to /profile and deleting the profile to /account", () => {
    render(<PrivacyPage />);
    const text = screen.getByText(/You can change your display name on your/);
    expect(text).toHaveTextContent(
      "You can change your display name on your profile page, or delete your Who’s Going profile to leave every event at once on your account page. To report a display name",
    );
    expect(within(text).getByRole("link", { name: "profile page" })).toHaveAttribute("href", "/profile");
    expect(within(text).getByRole("link", { name: "account page" })).toHaveAttribute("href", "/account");
  });
});

describe("/privacy — map providers", () => {
  it("names the map tile providers in Your location", () => {
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Your location" }).closest("section");
    if (!section) throw new Error("Your location section not rendered");
    expect(section).toHaveTextContent(
      "Maps on Sheltüh use map tiles from Mapbox, or Esri when Mapbox isn’t available. To draw a map, your browser asks them for the area on screen, which shares your IP address and that area with them, as any web request does. We don’t send them your name or account details.",
    );
  });
});

describe("/privacy — Deleting your account", () => {
  // The owner's wording, approved word for word: change a sentence here only with their say-so.
  const PARAGRAPHS = [
    "You can delete your account yourself: sign in, go to Settings, then Delete your account. You’ll sign in again to confirm it’s you. If you host events, you can’t delete it yourself, because ticket buyers and payouts come first: email support@sheltuh.com.au from the address on your account and we’ll reply within 30 days about closing your host page and account. Some records of sales must be kept by law. Can’t sign in? Email support@sheltuh.com.au from the address on your account.",
    "What’s deleted straight away: your sign-in, on every device; your profile, profile photo and other photos; your messages and conversations (the other person loses them too), and your blocks; your saved events, follows, Who’s Going and “I’m going” taps; waitlist places joined with this account or its email; an organiser application with no events.",
    "What’s kept, and for how long: orders bought with this account’s email, with the email and the amounts, as financial records (organisers no longer see your name or email on them); orders bought with another email address keep your name and email for their organisers, and our support team can withdraw them for each address you ask about; tickets passed on that were accepted, by you or from you, keep both people’s names and emails with the order; if we invited you to make an account, the email we invited is kept for up to 90 days after the invite was used or ran out; your tickets still work, and their QR codes are in your email; your username is held for 30 days; reports by or about you are kept until 2 years after they’re resolved, without your account; a record that the account was deleted (its id and the time, nothing else) for 35 days.",
    "We use that record to erase what our usage analytics holds about your account, and to delete the account again if we ever restore a database backup. Copies in our backups expire as the backups roll off. We can’t recall lists of buyers that organisers have already downloaded. Stripe keeps its own payment records, under its own privacy policy.",
  ];

  const paragraphs = (section: Element) => [...section.querySelectorAll("p")].map((p) => p.textContent?.replace(/\s+/g, " ").trim());

  it("with deletion switched on: the section, word for word, linkable as #account-deletion", () => {
    vi.stubEnv("ACCOUNT_DELETION", "1");
    render(<PrivacyPage />);
    const section = screen.getByRole("heading", { name: "Deleting your account" }).closest("section");
    if (!section) throw new Error("Deleting your account section not rendered");
    expect(section).toHaveAttribute("id", "account-deletion");
    expect(paragraphs(section)).toEqual(PARAGRAPHS);
    for (const link of within(section).getAllByRole("link")) expect(link).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
    expect(within(section).getAllByRole("link")).toHaveLength(2);
  });

  it("its figures are the ones the code enforces", () => {
    expect(PARAGRAPHS[0]).toContain(`within ${HOST_REPLY_DAYS} days`);
    expect(PARAGRAPHS[0]).toContain(SALES_RECORDS_KEPT);
    expect(PARAGRAPHS[2]).toContain(`up to ${ACCOUNT_INVITE_DAYS} days`);
    expect(PARAGRAPHS[2]).toContain(`held for ${USERNAME_HOLD_DAYS} days`);
    expect(PARAGRAPHS[2]).toContain(`until ${RESOLVED_REPORT_YEARS} years after`);
    expect(PARAGRAPHS[2]).toContain(`for ${ACCOUNT_DELETION_LOG_DAYS} days`);
  });

  it("with deletion switched on: the two sentences that said to email us point to the section instead", () => {
    vi.stubEnv("ACCOUNT_DELETION", "1");
    render(<PrivacyPage />);
    const main = document.body.textContent?.replace(/\s+/g, " ") ?? "";
    expect(main).toContain("switch themselves off for you. You can also delete your account yourself (see Deleting your account).");
    expect(main).toContain(
      "You can ask to access or correct the personal information we hold about you by emailing support@sheltuh.com.au, and delete your account yourself (see Deleting your account). We handle personal information in line with",
    );
    expect(main).not.toContain("ask us to delete what we hold about your account");
    expect(main).not.toContain("or to delete your account, by emailing");
    const links = screen.getAllByRole("link", { name: "Deleting your account" });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute("href", "#account-deletion");
    expect(document.getElementById("account-deletion")).not.toBeNull();
  });

  it("with deletion switched off (the default): the page reads as it did, and promises nothing you can't do yet", () => {
    render(<PrivacyPage />);
    expect(screen.queryByRole("heading", { name: "Deleting your account" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Deleting your account" })).toBeNull();
    const main = document.body.textContent?.replace(/\s+/g, " ") ?? "";
    expect(main).toContain("You can also ask us to delete what we hold about your account by emailing support@sheltuh.com.au.");
    expect(main).toContain(
      "You can ask to access or correct the personal information we hold about you, or to delete your account, by emailing support@sheltuh.com.au. We handle personal information in line with",
    );
    expect(main).not.toContain("delete your account yourself");
  });
});
