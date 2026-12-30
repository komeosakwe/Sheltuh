import type { Metadata } from "next";
import Link from "next/link";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { DETAILS_VISIBLE_MONTHS } from "@/lib/buyer-details";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { CHECK_IN_LOG_MONTHS } from "@/lib/retention";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";

export const metadata: Metadata = { title: "Privacy Policy — Sheltüh" };

export default function PrivacyPage() {
  // While members can't delete their own accounts (lib/server/account-deletion-flag.ts), the page says what it
  // always said: ask us. The wording below it is the owner's, approved word for word (tests/PrivacyPage.test.tsx).
  const selfServe = accountDeletionEnabled();
  const support = <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;
  const section = <a href="#account-deletion">Deleting your account</a>;
  return (
    <ContentPage
      eyebrow="Legal"
      title="Privacy Policy"
      intro="What we collect, why, and who else sees it."
    >
      <ContentSection title="What we collect">
        <ul>
          <li>
            Your email address and password when you create an account, or, if we offer sign-in with
            Google or Apple and you use it, what they share with us (see{" "}
            <a href="#google-apple">Signing in with Google or Apple</a>).
          </li>
          <li>
            The name and email address you enter at checkout, so we can send your tickets, and your
            order details. The organiser of the event also sees them (see{" "}
            <a href="#organiser-orders">What organisers see</a>).
          </li>
          <li>
            If you apply as an organiser: your organisation name, contact email, description,
            categories and website.
          </li>
          <li>Event details and photos that organisers submit.</li>
          <li>
            If you use Who&rsquo;s Going: the display name you choose, when you confirmed you&rsquo;re
            18 or older, and which events you&rsquo;ve added yourself to.
          </li>
          <li>
            If you use messages: the messages you send and receive, who you&rsquo;ve blocked, and any
            reports you make.
          </li>
          <li>
            If you check tickets at the door with the Sheltüh app: see{" "}
            <a href="#door-app">Door check-in in the app</a>.
          </li>
        </ul>
        <p>We only collect what we need to run the service.</p>
      </ContentSection>
      <ContentSection title="Signing in with Google or Apple" id="google-apple">
        <p>
          If we offer sign-in with Google or Apple, you can use it to create an account or sign in
          instead of a password. If you do, they ask you first, then share some details with us
          through Supabase, which runs our sign-in:
        </p>
        <ul>
          <li>
            Google: your name, email address, the web address of your profile photo, and your Google
            account ID.
          </li>
          <li>
            Apple: your email address (your real one, or a private relay address if you choose Hide
            My Email), an Apple account ID and, if you let Apple share it, your name. Apple only
            sends your name the first time.
          </li>
        </ul>
        <p>
          We use only the email address and the account ID: to sign you in, and to send your
          tickets and account emails. The other details are kept with your sign-in record, but we
          don&rsquo;t use them or show them to anyone. Your Who&rsquo;s Going display name is
          always the one you choose.
        </p>
        <ul>
          <li>
            If the email address Google or Apple shares is verified and already belongs to a
            Sheltüh account, you&rsquo;re signed in to that account: the two are linked
            automatically, and your password keeps working. So anyone who can sign in to that Google
            or Apple account can sign in to your Sheltüh account. Keep it secure.
          </li>
          <li>
            With Apple&rsquo;s Hide My Email, your account&rsquo;s email is a private relay address
            (ending in @privaterelay.appleid.com) that Apple forwards to you. It won&rsquo;t match an
            account you made with your own address, so you&rsquo;ll have a separate Sheltüh account.
            Your account page shows the address; for Who&rsquo;s Going, book tickets with it. You
            can manage forwarding in your Apple account settings.
          </li>
          <li>
            Google&rsquo;s and Apple&rsquo;s own privacy policies apply to what you give them.
            Signing out of Sheltüh doesn&rsquo;t sign you out of Google or Apple.
          </li>
        </ul>
      </ContentSection>
      <ContentSection title="Who’s Going" id="whos-going">
        <p>
          Who&rsquo;s Going is off unless you turn it on, one event at a time. You can add yourself to
          an event when you&rsquo;re signed in with a verified email address and hold a ticket for it
          booked with that same email. To check that, we match your account email against the
          event&rsquo;s ticket orders.
        </p>
        <ul>
          <li>
            People signed in to Sheltüh see your display name and initials on the events you&rsquo;ve
            added yourself to.
          </li>
          <li>People who aren&rsquo;t signed in only see how many people are going.</li>
          <li>
            Your display name is saved with your account, so you can add yourself to other events in
            one tap. It&rsquo;s the same on every event you add yourself to, so people signed in to
            Sheltüh can see which of those events you&rsquo;ve joined.
          </li>
          <li>We never show your email address or which ticket you hold.</li>
          <li>
            Other people who&rsquo;ve added themselves to the same event can send you a message request
            (see <a href="#messages">Messages</a>).
          </li>
          <li>Nothing is shown once an event has ended.</li>
        </ul>
        <p>
          You can remove yourself from an event at any time on its page. You can change your display
          name on your <Link href="/profile">profile page</Link>, or delete your Who&rsquo;s Going
          profile to leave every event at once on your <Link href="/account">account page</Link>.
          To report a display name that shouldn&rsquo;t be there, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </ContentSection>
      <ContentSection title="Messages" id="messages">
        <p>
          Members who&rsquo;ve both added themselves to the same event&rsquo;s Who&rsquo;s Going list
          can message each other on Sheltüh.
        </p>
        <ul>
          <li>
            First contact is a single message request, without links. Nothing more can be sent until
            the other person replies, and replying is how they accept.
          </li>
          <li>
            People you message see your display name and the event you&rsquo;re both going to, never
            your email address.
          </li>
          <li>
            If you decline a request, we won&rsquo;t notify the sender, but they won&rsquo;t be able to
            message you again. If you block someone, we won&rsquo;t notify them, but they&rsquo;ll no
            longer see your conversation or be able to message you, and you won&rsquo;t see each other
            on Who&rsquo;s Going lists. You can unblock people from your blocked members list.
          </li>
          <li>
            If you report someone, we keep a copy of the reported message, up to 20 messages from the
            conversation before it and their display name, so our team can review it, even if the
            messages or either account are later deleted.
          </li>
        </ul>
        <p>How long we keep it:</p>
        <ul>
          <li>Conversations and their messages are deleted 12 months after the last message.</li>
          <li>Reports are kept for 2 years after they&rsquo;re resolved, then deleted.</li>
          <li>
            Deleting your Who&rsquo;s Going profile deletes your conversations straight away, for both
            of you. Reports keep their copies.
          </li>
        </ul>
      </ContentSection>
      <ContentSection title="Your location" id="location">
        <p>
          Search can put what&rsquo;s on near you first. It&rsquo;s up to you whether to use it, and
          how.
        </p>
        <ul>
          <li>
            If you choose &ldquo;Use my location&rdquo;, your browser asks you first. If you
            allow it, your device&rsquo;s position is used only in your browser, to find the nearest
            suburb we know, and is then thrown away. It isn&rsquo;t sent to us, stored, or put in a
            web address.
          </li>
          <li>
            The map asks the same way: when you open it with no suburb saved, and when you press
            &ldquo;Near me&rdquo;. It centres on where you are, and if you say no it doesn&rsquo;t
            ask again on the map until your next browser session.
          </li>
          <li>
            You can type a suburb instead, or pick one from the list (the one you used last, or a
            city we suggest); a place you pick is remembered straight away. Either way, only the
            suburb&rsquo;s name is kept: on this device, in your browser&rsquo;s storage, so the
            search bar remembers it; and in the address of the search results page (for example
            /search?near=Fitzroy).
          </li>
          <li>
            Like any address you visit, that one reaches our website and our hosting
            provider&rsquo;s request logs. The suburb isn&rsquo;t saved in our database, isn&rsquo;t
            linked to your account, and isn&rsquo;t sent with our event searches: results are put in
            order in your browser.
          </li>
          <li>
            Sheltüh doesn&rsquo;t use your IP address to work out where you are for search, the map or
            results. Our usage analytics tools may estimate a country or city from it (see{" "}
            <a href="#analytics">Usage analytics</a>).
          </li>
          <li>
            Maps on Sheltüh use map tiles from Mapbox, or Esri when Mapbox isn&rsquo;t available. To
            draw a map, your browser asks them for the area on screen, which shares your IP address
            and that area with them, as any web request does. We don&rsquo;t send them your name or
            account details.
          </li>
        </ul>
        <p>
          To forget the suburb, choose &ldquo;All of Australia&rdquo; under the search
          bar&rsquo;s location (or search with the location left empty), or clear this
          site&rsquo;s data in your browser. Search results pages you&rsquo;ve visited, suburb and
          all, stay in your browser&rsquo;s history until you clear it there. You can turn
          location off for this site in your browser&rsquo;s settings at any time.
        </p>
      </ContentSection>
      <ContentSection title="What organisers see" id="organiser-orders">
        <p>
          Checkout tells you that your name and email are shared with the organiser of the event.
          For each order, its organiser sees:
        </p>
        <ul>
          <li>Your name and email address, the tickets you bought, what you paid and when.</li>
          <li>
            That, for {DETAILS_VISIBLE_MONTHS} months after the event ends. Then it&rsquo;s removed from their view.
            Files they exported are theirs, and we can&rsquo;t take them back.
          </li>
        </ul>
        <p>Organisers may use these details only for that event.</p>
        <p>Not shared:</p>
        <ul>
          <li>
            Your card details. Stripe handles those. Who&rsquo;s Going only ever shows display
            names.
          </li>
          <li>Orders placed before this change. Organisers can&rsquo;t see who bought them.</li>
        </ul>
        <p>
          Organisers can also email the people holding tickets to their events through Sheltüh.
          Each email has a link to stop messages from that organiser.
        </p>
        <p>
          To ask us to stop sharing your details for an order, email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </ContentSection>
      <ContentSection title="Door check-in in the app" id="door-app">
        {/* Each line checked against mobile/ (26 Dec 2026): sign-in src/app/(host)/sign-in.tsx, src/auth/supabase.ts and
            device-storage.ts; camera src/door/CameraScanner.tsx (QR only, frames never leave the phone); what's sent
            lib/api/types.ts CheckInInput and UndoCheckInInput; invalid codes not stored
            (ticket_check_ins_invalid_has_no_code); retention lib/retention.ts; on the phone src/door/offline/store.ts
            (24 hours after a row settles, prune, which runs while the door is open: src/door/offline/offline-door.ts
            init and PRUNE_EVERY_MS; another account's rows go when that account opens the door:
            OfflineDoorProvider.tsx) and src/door/cached-door-events.ts; keys this-device-only (mobile/README.md,
            "Accepted risks"); connection checks src/door/net-reachability.ts (iOS asks our origin; Android asks the OS);
            a session ended elsewhere leaves what the door saved (src/door/sign-out.ts); Android's QR reading is
            expo-camera's bundled Google ML Kit model (com.google.mlkit:barcode-scanning), which sends Google
            diagnostics; location only in src/fan/map/locate.ts (its callers filter on the phone), photos only in src/fan/account/pick-image.ts, no
            contacts module, the microphone blocked in app.config.ts; no ads or analytics package in
            mobile/package.json. Keep it true to the app. */}
        <p>
          Organisers can check tickets at their event&rsquo;s door with Door check-in in the Sheltüh app. It uses
          their Sheltüh account.
        </p>
        <ul>
          <li>
            <strong>Sign-in.</strong> You sign in through Supabase, which runs our sign-in. The app keeps you signed
            in on the phone, encrypted, until you sign out. Signing out on the website, resetting your password or
            deleting your account also ends the phone&rsquo;s session. If you do that anywhere but on that phone, what
            Door check-in saved on it (below) stays there, encrypted, until you sign out in the app, another account
            opens Door check-in on it, or you delete the app.
          </li>
          <li>
            <strong>Camera.</strong> Door check-in uses it only to read ticket QR codes, on the phone. Nothing is
            recorded: only the code it reads is sent to us. You can leave camera access off and type codes instead.
          </li>
          <li>
            <strong>What we receive.</strong> The codes you scan or type, your reasons when you undo a check-in, and
            which account checked each ticket in, and when. We use them to check tickets and keep the event&rsquo;s
            check-in record. A code that isn&rsquo;t one of the organiser&rsquo;s tickets is checked, then not kept.
            The event&rsquo;s organiser and Sheltüh can see the record. It&rsquo;s deleted {CHECK_IN_LOG_MONTHS}{" "}
            months after the event ends.
          </li>
          <li>
            <strong>On the phone.</strong> With Offline door on, the app keeps the codes scanned at each event,
            encrypted, so it can spot a repeat and sync let-ins later. 24 hours after Sheltüh has answered for a
            code (or the next time Door check-in is opened after that), only its last 4 characters are kept. The list
            of your events is saved too, encrypted. The keys stay in the phone&rsquo;s secure storage and never leave
            that phone, so a backup restored on another phone can&rsquo;t read any of it. Signing out in the app
            deletes all of it.
          </li>
          <li>
            <strong>Connection checks.</strong> To tell whether it&rsquo;s online, the app asks only
            sheltuh.com.au (on Android, it asks the phone).
          </li>
          <li>
            <strong>Google&rsquo;s barcode scanner, on Android.</strong> There, the app reads QR codes with
            Google&rsquo;s ML Kit. It runs on the phone, and sends Google diagnostic data (device information, the
            app&rsquo;s version, and performance and error measurements).
          </li>
          <li>
            <strong>What it doesn&rsquo;t use.</strong> Door check-in doesn&rsquo;t use your location, contacts,
            photos or microphone, and the app has no ads or ad tracking. Elsewhere in the app, your location is used
            only if you ask for it, to centre the map or find events near you, and it isn&rsquo;t sent to us. We get a
            photo only when you choose one to add.
          </li>
          <li>
            <strong>If you hold a ticket.</strong> When your ticket is scanned, the check-in and its time are
            recorded. The app shows the organiser the ticket type, its seat if it has one, which ticket of the order
            it is and the last 4 characters of its code, never your name or email.
          </li>
        </ul>
      </ContentSection>
      <ContentSection title="Payments">
        <p>
          Card payments are handled by Stripe. We never see or store your card number. Stripe’s
          own privacy policy applies to the information you give it.
        </p>
        <p>
          Stripe&rsquo;s script loads on our payment page, including when you open it and
          don&rsquo;t pay, and collects information about your device and how the page is used, to
          help prevent fraud. Stripe&rsquo;s privacy policy covers that too.
        </p>
      </ContentSection>
      <ContentSection title="Usage analytics" id="analytics">
        {/* The PostHog project is in PostHog's EU cloud (owner's choice, Nov 2026). This section also says
            PostHog is set not to keep IP addresses: that needs the "Discard client IP data" setting on in
            the PostHog project (docs/DEPLOYMENT.md, "Usage and marketing analytics", step 1: required), and
            the GeoIP check there. Keep the wording true to how the project is set up. */}
        <p>
          We measure how Sheltüh is used (which pages are visited, how people find us and whether
          they come back) so we can make it better. We use two tools for that.
        </p>
        <ul>
          <li>
            <strong>PostHog</strong> records page views and a few actions: opening an event, starting
            and finishing a checkout (the number of tickets and the amount, never an order number or
            ticket code), saving an event, following an organiser, joining Who&rsquo;s Going, using
            “Near me”, searching (only whether you used words or a place, never which) and signing
            in or up. If you&rsquo;re signed in, these are linked to a random account ID, not your
            name, email address or phone number. It doesn&rsquo;t record your screen, what you type
            or the words you search for, and it sets no cookies: a random ID is kept in your
            browser&rsquo;s storage. Web addresses are cut down before they&rsquo;re sent, so links
            with a private code or token in them are never recorded. It reaches PostHog through our
            own address, and your cookies and the page you came from aren&rsquo;t passed on. If the
            site breaks in your browser, PostHog also gets an error report (the kind of error, its
            message and where in the page&rsquo;s code it happened) so we can fix it. Before it&rsquo;s sent, we remove the
            details we can recognise in it, such as email addresses, web address parameters, quoted
            text, codes and long numbers. The data is kept by PostHog in the European Union.
          </li>
          <li>
            <strong>Vercel Web Analytics and Speed Insights</strong> (our host) count page views and
            visitors without cookies or a profile of you, note where visits came from, your country,
            and your device and browser type, and measure how fast pages load.
          </li>
        </ul>
        <p>
          Like any website, both tools receive your IP address and your browser&rsquo;s user agent (its
          name, version and your device type) with each request. They use the IP address to estimate
          where you are, at country or city level, and the user agent to tell devices and browsers
          apart. PostHog is set not to keep your IP address;
          Vercel handles the address as described in its own privacy policy.
        </p>
        <p>
          We don&rsquo;t use this for advertising, we don&rsquo;t sell it, and it isn&rsquo;t shared
          with ad networks. Pages for Sheltüh&rsquo;s own administrators aren&rsquo;t measured. A link
          we share may carry a campaign tag (such as <code>utm_source=instagram</code>) so we can see
          which of our posts brought you here.
        </p>
        <p>
          To opt out, turn on Do Not Track or Global Privacy Control in your browser: both tools then
          switch themselves off for you.{" "}
          {selfServe ? (
            <>You can also delete your account yourself (see {section}).</>
          ) : (
            <>You can also ask us to delete what we hold about your account by emailing {support}.</>
          )}
        </p>
      </ContentSection>
      <ContentSection title="Error reports" id="error-reports">
        {/* Keep this true to lib/sentry/ and the Sentry project's settings (docs/DEPLOYMENT.md, "Error tracking (Sentry)"). */}
        <p>
          When something breaks on Sheltüh, we send a report to <strong>Sentry</strong> so we can find
          and fix it. It says what failed, which page it was on, your browser and device type, and the
          steps just before it, such as the pages and buttons used. It doesn&rsquo;t record your screen
          or what you type.
        </p>
        <p>
          Before a report is sent, we take out cookies, web address parameters, and the email
          addresses, codes and order numbers we can recognise. Sentry receives your IP address with a
          report, as any website does, and is set not to keep it. The reports are stored in Germany.
          We only use them to fix problems, so opting out of usage analytics doesn&rsquo;t turn them
          off.
        </p>
      </ContentSection>
      <ContentSection title="Sales contacts" id="sales-contacts">
        {/* Keep this true to lib/server/sales-sync.ts and sales-claude.ts (docs/architecture.md, "Sales tracker: Gmail"). */}
        <p>
          If we contact you about hosting, events at your venue, sponsoring or funding, we keep your
          name, business, contact details, our notes (such as the kind of events you run and what
          working together could be worth), and a short history of when we were in touch and what you
          said. We get these from you, from public sources such as your website, from people who
          introduce us, or from emails between us. If you have a host account on Sheltüh, we may link
          it to see how many live events you have, when the next one is and how many tickets
          you&rsquo;ve sold. That never includes who bought them.
        </p>
        <p>
          We use <strong>Claude</strong>, an AI service made by Anthropic, to sort those emails. It
          reads your replies, and the subject and opening lines of emails we send, and writes a
          one-line summary. We take out the email addresses and phone numbers we can recognise first.
          Anthropic stores this in the United States and may process it in other countries.
        </p>
        <p>
          We never use this for tickets, orders or messages on Sheltüh. If you ask us to stop, we
          stop. To see, correct or delete what we hold, email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. If we delete your details, we
          keep only a scrambled copy of your email address, or of your phone number if that&rsquo;s
          all we had, so we don&rsquo;t contact you again.
        </p>
      </ContentSection>
      <ContentSection title="Who we share it with">
        <p>
          We use service providers to run Sheltüh — for hosting, sign-in, our database (located in Sydney),
          payments, usage analytics, error reports, sending email and sorting our{" "}
          <a href="#sales-contacts">sales emails</a>. They only handle data on our behalf. Organisers see
          who bought tickets to their own events (see{" "}
          <a href="#organiser-orders">What organisers see</a>). We don’t sell your personal information.
        </p>
      </ContentSection>
      <ContentSection title="Marketing email">
        <p>
          We’ll only send you marketing email if you’ve agreed to it. The exception is businesses: we
          may email a publicly listed business address about hosting, venues, sponsoring or funding, where it
          relates to that person’s work. Every message will have a way to opt out. Ticket and account
          emails are not marketing.
        </p>
      </ContentSection>
      {selfServe && (
        <ContentSection title="Deleting your account" id="account-deletion">
          <p>
            You can delete your account yourself: sign in, go to Settings, then Delete your account. You&rsquo;ll sign
            in again to confirm it&rsquo;s you. If you host events, you can&rsquo;t delete it yourself, because ticket
            buyers and payouts come first: email {support} from the address on your account and we&rsquo;ll reply
            within 30 days about closing your host page and account. Some records of sales must be kept by law.
            Can&rsquo;t sign in? Email {support} from the address on your account.
          </p>
          <p>
            What&rsquo;s deleted straight away: your sign-in, on every device; your profile, profile photo and other
            photos; your messages and conversations (the other person loses them too), and your blocks; your saved
            events, follows, Who&rsquo;s Going and &ldquo;I&rsquo;m going&rdquo; taps; waitlist places joined with this
            account or its email; an organiser application with no events.
          </p>
          <p>
            What&rsquo;s kept, and for how long: orders bought with this account&rsquo;s email, with the email and the
            amounts, as financial records (organisers no longer see your name or email on them); orders bought with
            another email address keep your name and email for their organisers, and our support team can withdraw
            them for each address you ask about; tickets passed on that were accepted, by you or from you, keep both
            people&rsquo;s names and emails with the order; if we invited you to make an account, the email we invited
            is kept for up to 90 days after the invite was used or ran out; your tickets still work, and their QR
            codes are in your email; your username is held for 30 days; reports by or about you are kept until 2 years
            after they&rsquo;re resolved, without your account; a record that the account was deleted (its id and the
            time, nothing else) for 35 days.
          </p>
          <p>
            We use that record to erase what our usage analytics holds about your account, and to delete the account
            again if we ever restore a database backup. Copies in our backups expire as the backups roll off. We
            can&rsquo;t recall lists of buyers that organisers have already downloaded. Stripe keeps its own payment
            records, under its own privacy policy.
          </p>
        </ContentSection>
      )}
      <ContentSection title="Your choices">
        <p>
          {selfServe ? (
            <>
              You can ask to access or correct the personal information we hold about you by emailing {support}, and
              delete your account yourself (see {section}).
            </>
          ) : (
            <>
              You can ask to access or correct the personal information we hold about you, or to delete your account,
              by emailing {support}.
            </>
          )}{" "}
          We handle personal information in line with the Privacy Act 1988 (Cth) and the Australian Privacy Principles.
        </p>
      </ContentSection>
    </ContentPage>
  );
}
