# Publishing the Sheltüh app

This guide covers getting the Sheltüh app (`mobile/`) into the App Store and Google Play. It's written for the owner. Steps marked **(engineer)** need someone who can run commands in `mobile/`.

**What the app is.** Sheltüh in your pocket, for iPhone and Android phones. People create an account, find events in Melbourne on a map, in a feed and by search, buy tickets in the app, and show them at the door. Hosts also check tickets in with it. Posting events and the host dashboard stay on sheltuh.com.au.

**What this guide replaces.** Until December 2026 it described a door-only app that sold nothing. Don't reuse store text, privacy answers or age-rating answers from that version.

**How far it's checked.** Apple's pages were read on 2 December 2026 for the door-only version. The parts about payments, user content and the age rating were rewritten on 22 December 2026 from the app's code, **without re-reading either store's rules**. They're marked *check before submitting*. Google's and Expo's pages couldn't be read at either time: those points are marked *unverified*. This isn't legal advice: see "Questions for counsel".

---

## 1. Accounts

### Apple Developer Program

1. **Decide: individual or organisation.**
   - **Individual.** No D-U-N-S number needed, but your own legal name is shown as the seller on the App Store.
   - **Organisation.** The company name is shown as the seller. It must be a legal entity, such as a Pty Ltd: Apple doesn't accept business names, trade names or sole traders. You also need a D-U-N-S number, a work email on your own domain (for example you@sheltuh.com.au) and a public website.
   - The fee is US$99 a year, charged in local currency.
2. **Organisation only: get a free D-U-N-S number first.**
   - Use Apple's lookup during enrolment (developer.apple.com/enroll/duns-lookup). If your company isn't listed, Apple sends your details to Dun & Bradstreet, and they issue one free.
   - Have the company's legal name exactly as registered with ASIC, its address and its registration documents ready. D&B may contact you.
   - It takes up to **5 business days** for D&B, then up to **2 business days** for Apple. Paying to expedite doesn't speed it up. If it takes more than two weeks, email D&B.
3. Turn on two-factor authentication on the Apple Account you'll enrol with.
4. Enrol at developer.apple.com/programs/enroll.
5. In App Store Connect, set your **EU trader status**. Apple asks every developer, even if you don't sell in the EU. If you're a trader, your address, phone and email appear on EU product pages. Ask counsel which applies.

### Google Play Console *(unverified)*

1. **Decide: personal or organisation.**
   - An organisation account needs a D-U-N-S number (the same one Apple uses) and shows the company name.
   - A **personal account made after 13 November 2023** can't publish to production until it has run a **closed test with at least 12 testers, opted in for the last 14 days in a row**. Then you apply for production access, which Google usually reviews within about 7 days.
2. **If you go personal, plan for that gate.**
   - Line up 15 or more testers with Android phones (organisers, staff, friends) and ask them to stay opted in the whole time.
   - Budget at least three weeks before a public Android release.
   - With a Pty Ltd, an organisation account avoids the gate.
3. Sign up at play.google.com/console. There's a one-off fee (US$25 at the time of writing), and Google checks your identity before you can publish.

### Expo (builds and submission)

1. Make an Expo account at expo.dev. Ideally use an organisation owned by the business, not a personal login.
2. **(engineer)** In `mobile/`, run `npx eas-cli login`, then `npx eas-cli init` with the three public values from step 3 set in the same command. The app's config refuses to load without them, and `init` reads it before it makes the project:

   ```sh
   EXPO_PUBLIC_API_ORIGIN=https://sheltuh.com.au \
   EXPO_PUBLIC_SUPABASE_URL=<the Supabase URL> \
   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<the publishable key> \
   npx eas-cli init
   ```

   - This makes the EAS project and gives a **projectId**.
   - Our config is `app.config.ts`, so EAS will most likely print the id rather than write it. Add it as `extra: { eas: { projectId: "…" } }` and commit it. `eas.json` needs a clean commit before any build.
3. **(engineer)** Add the build's values to the **production** EAS environment, as `mobile/README.md` says:
   - `EXPO_PUBLIC_API_ORIGIN=https://sheltuh.com.au`
   - the Supabase URL and the **publishable** key
   - `GOOGLE_MAPS_ANDROID_API_KEY`: the Android map's own Google Maps key, limited to this app (`mobile/README.md`, "The Android map's key"). A production build for Android refuses to start without it.
   - `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`: Stripe's live **publishable** key (`pk_live_…`)
   - `EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID`, once the Apple Pay merchant ID exists

   Never add a secret key. A build that finds one in a public value refuses to start.

   For Continue with Apple and Google, add their values too (`DEPLOYMENT.md`, "Continue with Apple and Google in the app"). Without them the app offers email sign-in only.
4. **(engineer)** Run `npx eas-cli credentials`.
   - iOS: let EAS make the distribution certificate and provisioning profile. It asks you to sign in to Apple.
   - Android: let EAS make the upload keystore.
   - For `eas submit`, add a Google Play service-account key. Keep the key file out of git.
5. **Sign in with Apple capability.** Every iOS build has the Sign in with Apple entitlement (the `expo-apple-authentication` plugin in `app.config.ts` adds it). EAS should turn the capability on for the App ID when it syncs capabilities *(unverified)*. After the first build, check developer.apple.com → Identifiers: `au.com.sheltuh.app` (and `au.com.sheltuh.app.dev`) have Sign in with Apple on.
6. **Guideline 4.8.** An iOS app that offers Google sign-in must also offer Sign in with Apple. A production build that lists `google` without `apple` in `EXPO_PUBLIC_AUTH_PROVIDERS` refuses to build. Android shows Google only: Apple's sign-in has no Android version in the app.

### Apple Pay: merchant ID and Stripe's certificate *(Stripe's steps unverified)*

Apple Pay in the iOS app needs an Apple merchant ID and a payment processing certificate that Stripe makes. Without them the app still offers card payment; Apple Pay just doesn't show. Stripe's pages couldn't be read when this was written: follow Stripe's current Apple Pay guide for iOS if a screen differs.

1. **Make the merchant ID.** developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → **+** → **Merchant IDs**. Description: `Sheltüh`. Identifier: `merchant.au.com.sheltuh` (the build accepts `merchant.` followed by lower-case letters, digits, dots or hyphens).
2. **Ask Stripe for a certificate request.** In the Stripe Dashboard of the **platform** account (the one the checkout charges on; organisers' connected accounts need nothing), in live mode: Settings → Payment methods → Apple Pay → iOS certificates → add a new application. Download the certificate signing request (`.certSigningRequest`) Stripe gives you. Use Stripe's file, not one made on your own computer: the private key has to stay at Stripe.
3. **Make the certificate at Apple.** Back in Identifiers, open the merchant ID → **Apple Pay Payment Processing Certificate** → **Create Certificate**. Upload Stripe's request, download the `.cer` Apple makes, and upload that `.cer` to the same place in Stripe.
4. **Add the merchant ID to the app.** Identifiers → `au.com.sheltuh.app` → tick **Apple Pay Payment Processing** → **Edit** → choose the merchant ID → Save. EAS may do this itself when it syncs capabilities *(unverified)*: check it after the first build either way.
5. **(engineer)** Add `EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID=merchant.au.com.sheltuh` to the **production** EAS environment, then build again. Only a build made after this has the Apple Pay entitlement.
6. **Check it on a real iPhone** (part 9): a paid ticket with Apple Pay, then refund it.
7. **Diary note.** Apple's payment processing certificates expire *(about 25 months: unverified)*. Make a new one the same way before then, or Apple Pay stops working in the app. No key, certificate or request file goes in git.

---

## 2. Decisions to make

1. **Bundle and package id: keep `au.com.sheltuh.app`.** Neither store lets you change it after the first upload. Never submit the development id, `au.com.sheltuh.app.dev`.
2. **Store name and subtitle.** Recommended:
   - Name: **Sheltüh**. If it's taken: **Sheltüh: events & tickets**.
   - Subtitle: **Find your night in Melbourne** (28 characters; the limit is 30).
3. **Category.** Apple: **Entertainment** as primary, **Lifestyle** as secondary. Google: **Events**.
4. **Payments: Stripe, not in-app purchase.** Tickets are for real-world events, used outside the app. Apple's guideline 3.1.3(e) and Google's payments policy have such goods paid for outside their own billing *(check before submitting)*. Say so in the review notes (part 6). The app must never sell anything digital this way.
5. **Browsing needs an account. Decided by the owner (December 2026): the app keeps sign-in first.** Apple's guideline 5.1.1(v) can still treat that as a reason to reject, because browsing alone doesn't need an account. The review notes (part 6) explain why, so keep that paragraph. If Apple rejects it anyway, the owner decides again.
6. **Age rating.** Answer from what the app really has *(questionnaire wording not re-read: check before submitting)*:
   - people add a display name, a photo, a cover photo, a bio, interests and links (Instagram, Spotify and up to 3 others) that other members can see, so **user-generated content: yes**;
   - people can report and block each other in the app;
   - events can be 18+ and can mention alcohol, so answer the **alcohol** questions "infrequent or mild";
   - no gambling, no ads, no unrestricted web browser, no chat in the app;
   - your location shows only to you.

   Don't expect 4+. **Google target audience: 18 and over**, because a Who's going profile needs the person to be 18.
7. **Support URL:** `https://sheltuh.com.au/help`. **Marketing URL (optional):** `https://sheltuh.com.au`.
8. **Privacy policy URL:** `https://sheltuh.com.au/privacy`. Both stores require it, and the app links to it on Welcome (About and legal), at sign-up and at checkout.
9. **Where to sell.** Recommended: **Australia only** for the first release, **Free**.
10. **Version.** The app is `1.0.0`. EAS raises the build number itself.

---

## 3. Store listing drafts

These are in plain English. Apple doesn't allow other platforms' names in iOS text. Don't put prices or the booking fee in any store text. Don't promise anything the app doesn't do: no refunds in the app, no notifications, no Apple or Google Wallet passes, no messages, no posting events.

**App name (both):** Sheltüh

**Apple subtitle (30 max):** Find your night in Melbourne

**Google short description (80 max):**
Gigs, art, fashion and culture in Melbourne. Find a night and get your ticket.

**Apple promotional text (170 max):**
Where are you tonight? Gigs, openings, workshops and pop-ups in Melbourne, on one map. Find your night, get your ticket and go.

**Apple keywords (100 bytes max):**
`events,tickets,melbourne,gigs,live music,art,fashion,culture,nightlife,workshop,exhibition,whats on`

**Full description (4,000 max):**

> Where are you tonight?
>
> Sheltüh is for creative nights in Melbourne: live music, art, fashion, culture, workshops and pop-ups. Find one, get your ticket and go.
>
> FIND YOUR NIGHT
> • See what's on around you on a map, or scroll the feed.
> • Filter by date, area, price and type, or search for an event, a venue or a host.
> • Save events for later, and follow the hosts you like.
>
> TICKETS IN THE APP
> • The price you see includes the booking fee.
> • Pay by card. For seated events, choose your own seats.
> • Your tickets are in the app with their QR codes, even when the signal drops.
> • Can't make it? Send a ticket to a friend.
>
> SEE WHO'S GOING
> • See how many people are going, once there are a few.
> • You choose whether you're shown.
> • Report or block anyone, any time.
>
> FOR HOSTS
> Check people in at your door: scan tickets, watch the count, and keep going if the signal drops. Apply to host at sheltuh.com.au.
>
> No ads. No tracking.
>
> Questions? Email support@sheltuh.com.au.

Add "Apple Pay" (iOS) or "Google Pay" (Android) to the payment line only once it works in the build you submit.

---

## 4. Privacy answers

These come from the app's code, so recheck them whenever the app changes. `PRIVACY_MANIFEST` in `mobile/app.config.ts` must list the same types as Apple's label.

### What the app collects

| What | Why | Who else gets it |
| --- | --- | --- |
| Email address | Sign-in, tickets and receipts | The host of an event you buy a ticket for |
| Name | On your order; your display name, if you make a profile | The host of an event you buy a ticket for. Other members see your display name only if you choose to be shown |
| Account id | Ties your account to your tickets, saves and check-ins | Nobody |
| Orders and tickets | Your tickets, receipts and refunds | The host |
| Profile photo and cover photo, if you add them | Your profile | Other members, only if you make your profile visible |
| Profile bio, interests and links (Instagram, Spotify and up to 3 others), if you add them | Your profile | Other members, only if you make your profile visible |
| The name and email of someone you send a ticket to | Emailing them the offer | They see your name. Once they accept, the event's host can see their name and email |
| Saved events, followed hosts, "I'm going" | Those features | Others see only totals, unless you're shown on Who's going: then other members with a profile see your display name for that event |
| Reports you send about a person or an event | Safety | Sheltüh's team only. The host isn't told who reported |
| Ticket codes scanned, undo reasons, who checked in and when (hosts) | The door | The event's host |
| Words you search for | Finding events | Nobody. Recent searches stay on the phone |
| Card details | Paying | **Stripe only**. They go straight from Stripe's own field to Stripe; Sheltüh never sees them |

Not collected:

- **Location.** The map, and the "Near me" and "Nearest" filters, use it on the phone. It's never sent.
- **Any other photo.** The app gets only the photo you choose, through the phone's own picker, and asks for no access to the rest. It crops and shrinks a copy on the phone, which leaves out where and when it was taken, and sends that copy.
- **The camera picture.** It's read on the phone; only the ticket code is sent.
- **Contacts and phone number.** Never asked for.
- **An advertising ID.** The app has no ads, analytics or crash tools.

An event page view is counted without an account.

### App Store privacy label

1. **Data used to track you:** None. **Tracking:** No.
2. **Data linked to you**, all for **App Functionality** only:

| Apple category | What it is |
| --- | --- |
| Contact Info → Email Address | Sign-in, tickets and receipts |
| Contact Info → Name | The name on your order; your display name; the name of someone you send a ticket to |
| Identifiers → User ID | Your Sheltüh account id |
| Purchases → Purchase History | Your orders and tickets |
| User Content → Photos or Videos | Your profile photo and cover photo |
| User Content → Other User Content | Your bio, interests and links, reports, ticket codes typed or scanned, undo reasons |
| Usage Data → Other Usage Data | Saves, follows, going, and check-ins made by your account |

3. **Payment info.** Stripe's software takes the card, and Sheltüh never has access to it. Apple's guidance lets you leave payment info out in that case *(check before submitting)*. Stripe's own privacy manifest is inside the build.
4. **Search history: a question for counsel.** Searches reach our server to be answered and aren't saved to your account. Check whether server logs keep them.
5. **Google sign-in** also gives Sheltüh the Google account's photo address, which the app never shows. Whether it must be declared is a question for counsel.

### Google Play Data safety *(form wording unverified)*

1. **Collects or shares required user data?** Yes. **All encrypted in transit?** Yes.
2. **Collected**, for app functionality and account management:
   - Personal info → **Name**, **Email address**, **User IDs**
   - Financial info → **Purchase history**
   - Photos and videos → **Photos** (profile photo and cover photo; optional)
   - App activity → **Other user-generated content** (bio, interests, links, reports), **Other actions** (saves, follows, going, check-ins), **In-app search history** (check with counsel, as above)
   - App info and performance → **Diagnostics**, and **Device or other IDs**: Google's barcode reader (ML Kit) sends its own diagnostics to Google, for analytics. Check developers.google.com/ml-kit/android-data-disclosure *(not read for this guide)*.
3. **Shared:** **Name** and **Email address**, with the host of an event the person buys a ticket for. The app says so at checkout. Supabase, Vercel and Stripe process data for us, which doesn't count as sharing *(unverified)*. Check whether Google Maps in the Android app, and Stripe's fraud checks, need their own lines.
4. **Can users ask for deletion?** Yes, in the app, and at `https://sheltuh.com.au/account/delete`.

The privacy policy, Apple's label and Google's form must all say the same thing.

---

## 5. Screenshots

1. **iPhone only.** The app is phone-only (`supportsTablet: false`), so no iPad screenshots are needed. Apple may still try it on an iPad, where it runs as an iPhone app, so check that too.
2. **Apple, required:** at least one screenshot for **iPhone with Dynamic Island**, at **1206 × 2622** or **1179 × 2556**, portrait. Recommended: also the **6.9" set at 1320 × 2868** portrait (Apple's "iPhone with Dynamic Island, large display": 16 Pro Max, 17 Pro Max; 1290 × 2796 and 1260 × 2736 are accepted there too). With a 6.9" set, no 6.5" set (1284 × 2778) is needed. 1 to 10 per size, PNG or JPEG, no transparency. *(Sizes checked 29 December 2026.)*
3. **Google Play** *(unverified)*: at least 2 phone screenshots, a **512 × 512 icon** and a **1024 × 500 feature graphic**.
4. **What to show, in this order:** the map; the feed; an event page; choosing tickets; a ticket with its QR code; the door's green **LET IN**.
5. **Take them on a real phone**, from the build you submit. Use test events, test accounts and photos you have the right to use: no real names, emails or ticket codes.
6. **Captions** are optional. Use Instrument Sans. Use Bootzy only if its licence covers store graphics.

---

## 6. The demo account for review

**Reviewers need a working demo account**, with the back end on. The app is sign-in first, so without one they can't get past Welcome and the app will be rejected.

**Never put the real email, password, codes or links in this file or anywhere in the repo.** The notes below have placeholders in brackets: fill them in only in App Store Connect and Play Console.

1. **Make a test account** on sheltuh.com.au, with an email and password used for nothing else. Verify its email, give it a Who's going profile and approve it as an organiser. Don't make it an admin.
2. **Publish two test events** with Sheltüh tickets, called "App Review test event (not a real event)":
   - **One for the door**: free, starting before you submit and ending at least **4 weeks** later. The door shows an event from 12 hours before it starts until it ends.
   - **One to book**: free, a few weeks away, so the reviewer can get a ticket without paying.
3. **Paid tickets.** The live app takes real money, and Stripe's test cards don't work in it. Say in the notes that the free event shows the whole booking journey. If a reviewer wants to see payment, offer a low-priced test event and refund it.
4. **Claim test tickets** for the door event with an address you control (4 free tickets per address per event). Put the QR images on a private page and list the codes in the notes.
5. **Before every submission:** log in with the demo account on a phone that has never had the app, check both events are still on, undo any check-ins, and update the notes.
6. **During review:** don't change the account's password, don't "sign out everywhere", and keep Supabase CAPTCHA **off**.
7. **Paste this** into App Review notes (Apple) and App access instructions (Google), filling in the brackets:

> Sheltüh is an events guide and ticket shop for real-world events in Melbourne, Australia. Tickets are for entry to in-person events, so they're paid for with Stripe (card, and Apple Pay or Google Pay where offered), not in-app purchase. The app sells nothing digital.
>
> **Why the app needs an account.** Sheltüh is built around the person's own account:
> - Tickets are issued to it. The app keeps them there, so they open at the door without a connection, and can be sent to someone else.
> - Who's going shows members to each other. Only people signed in, with a confirmed email and a profile of their own, can open the list, and each person chooses whether they're shown.
> - Safety depends on it. Reporting and blocking work between accounts, so we can act on a report, and two people who are blocked don't see each other's profile or plans.
>
> Creating an account is free, and it can be deleted in the app. Anyone can look through the same events without an account on our website, https://sheltuh.com.au.
>
> Demo account (test data only): [demo email] / [demo password]. It's ready to use: no code or second step is needed.
>
> 1. Log in on the first screen. The map and feed show events in Melbourne.
> 2. To book: search "App Review test event", open "[booking event name]", tap Get tickets and finish the free booking. The ticket is in Me, under Tickets.
> 3. To check tickets in: Me → Door check-in → "[door event name]". Allow the camera and scan the QR codes at [link], or type a code: [CODE-1].
> 4. To delete an account: Me → Account → Delete account, or without logging in: Welcome → About and legal → Delete your account. Please use a new account, not the demo account.
> 5. To report or block someone: open an event with people going, tap the going line under the host, then See who's going, open a person, then the menu beside their name. To report an event: the menu at the top right of its page.
>
> Location is only used to show you on the map and find events near you, and never leaves the phone. The camera only reads ticket QR codes. Posting events is on our website. Test events run until [date]. Contact: [name, phone, support@sheltuh.com.au].

If the build offers Continue with Apple and Google, add:

> Sign in with Apple and Sign in with Google are on the Log in and Sign up screens (Google only on Android). Door check-in needs the demo account above.

---

## 7. Account deletion and people's safety

1. **Deleting an account is in the app.** Me → Account → Delete account, and signed out from Welcome → About and legal. It says what's deleted and what's kept, confirms it's really the person, then deletes. Apple's guideline 5.1.1(v) requires it.
2. **On the web:** `https://sheltuh.com.au/account/delete`, for Google's Data safety form. On 22 December 2026 it was still a **404 on the live site**: deploy the website's account deletion **before** submitting, with `ACCOUNT_DELETION=1` (it's off until you set it).
3. **Apple sign-in and deletion.** Apple requires an app with Sign in with Apple to revoke the account's Apple authorisation when it's deleted. The code does it, and needs its Vercel values (`supabase-setup.md`, "Account deletion"). Test it on a real iPhone before a build offers Apple sign-in.
4. **Content from users.** Apple's guideline 1.2 asks for a way to report, a way to block, a published contact, and action on reports. The app has report and block on every person's profile, and a report on every event (its menu, and a ticket's menu). **Someone has to read the reports**: `supabase-setup.md` says how to work the queue. Aim to act within 24 hours.

---

## 8. Build and submit

**(engineer)** Run these in `mobile/` after committing. `eas.json` refuses uncommitted work.

1. **Build both apps:** `npx eas-cli build --platform all --profile production`.
   - EAS raises the build numbers itself.
   - The build stops if the public values are wrong or don't point at https://sheltuh.com.au, or if the Android map's key is missing.
2. **iOS to TestFlight:** `npx eas-cli submit --platform ios --profile production`.
   - When Apple has processed it, add yourself and your team as **internal testers** in TestFlight.
   - Run the device pass in part 9.
3. **Android to internal testing:** `npx eas-cli submit --platform android --profile production`. This sends it to the **internal** track as a **draft**.
   - Google usually needs the very first upload done by hand. If `eas submit` refuses, download the `.aab` from EAS and upload it once in Play Console *(unverified)*.
   - Then roll the draft out to internal testers.
4. **Personal Play account only:** make a closed-testing release with 12 or more testers opted in for 14 days in a row, then apply for production access.
5. **Fill in the store forms.**
   - **Apple:** privacy label, age rating, App Review information (part 6), screenshots, copyright ("2026 [legal name]") and pricing (Free, Australia).
   - **Google:** Data safety, content rating, target audience (18+), App access (part 6), Ads (No), store listing and countries.
6. **Release.**
   - **Apple:** submit for review and choose **manual release**, so you pick the day.
   - **Google:** promote the tested build to **production**, ideally as a staged rollout.

---

## 9. Device pass (real iPhone and real Android, before submitting)

**None of this has been done yet.** Everything so far was tested by automated tests and in a web preview, never on a phone. Use a production or TestFlight build, not Expo Go or the "Sheltüh Dev" build.

**Everyone**

1. **Launch.** The Ü winks, then Welcome. No developer menu. The icon and splash look right.
2. **Sign up and log in.** A new account with its emailed code; a wrong password; "Forgot password?". The keychain offers email and password together, and the code autofills. Apple and Google sign-in, if offered: `supabase-setup.md`, "Sign in with Google and Apple in the app".
3. **Map.** It loads on **Android** (the Google Maps key) and iPhone. Locate me asks once, and works after "Don't allow".
4. **Find.** Feed, filters, search, save, follow.
5. **Buy.** A free ticket; a paid ticket by card (a real one, then refund it); a declined card; a card that needs the bank's check, and the return to the app; Apple Pay and Google Pay, if offered; a seated event; leaving part-way.
6. **Tickets.** The QR scans at a door. It still opens in Airplane Mode. Sending a ticket, and the receipt email.
7. **People.** Show me as going, on and off; who's going; a profile; report; block. Report an event, from its menu and from a ticket's.
   - **Edit profile.** Change photo and Change cover, with a large photo straight from the camera (HEIC on an iPhone). No permission prompt appears on either phone. Remove each. Add Spotify, a link and interests, then open the links from the profile: they leave the app.
8. **Links.** A sheltuh.com.au event link opens the app (`mobile/README.md`, "Links").
9. **Log out, and delete an account.** Use a throwaway account.

**The door**

10. **Camera permission.**
   - The prompt appears only after you open an event and tap Continue.
   - **Deny it:** typing codes still works, and "Open Settings" works.
   - Allow it in Settings and come back: the scanner starts.
   - Android: try "Only this time".
11. **Scanning.**
   1. A **valid** ticket: LET IN, with a buzz, and the count goes up.
   2. A **made-up** code: DON'T LET IN.
   3. The same valid ticket again after 3 seconds: **Already checked in**, with Undo.
   4. **Undo** with a short reason, then scan again: LET IN.
12. **Camera controls.** Torch on and off. Stop and start the camera.
13. **Offline door.**
   - Turn on Offline door, then Airplane Mode, and scan: amber NOT VERIFIED.
   - "Let in, check later", then scan the same code again: it's refused on this phone.
   - Airplane Mode off: it syncs within seconds.
   - A ticket already used elsewhere appears under Needs review.
14. **Opening offline.** Start the app in Airplane Mode while signed in: "Couldn't reach Sheltüh" with Try again, not sign-in.
15. **Signing out.** Sign out with a let-in still waiting: the warning gives the count. After signing in again, nothing from before shows.
**Every screen**

16. **Keyboard on the smallest phone you have** (an iPhone SE, a small Android on Android 15 or 16):
    - The focused field stays above the keyboard on sign-in, reset and "Type a code".
    - The camera and its Torch and Stop controls don't jump.
    - After Go, the keyboard closes and the result shows over the camera. Check this with the offline banner up and at large text too.
    - Dragging dismisses the keyboard, and pull-to-refresh still works.
    - Android: no double gap above the keyboard.
    - The undo sheet rises with the keyboard. Check carefully on Android.
17. **External keyboard.**
    - Enter submits sign-in, reset, the code and the undo reason.
    - Tab order on sign-in is Email → Password → Forgot → Sign in.
    - With a hardware keyboard on iOS, the code field shouldn't lose focus after every code.
18. **Dark and light mode:** every screen is readable.
19. **Largest text size:** results and buttons still fit.
20. **VoiceOver and TalkBack.**
    - Sign in, open an event, and hear a result read out.
    - The result stays until dismissed, and focus returns to the code field after a typed code.
    - There's no focus trap in the undo sheet.
21. **Backgrounding.** Put the app in the background mid-scan and with a result showing:
    - the camera and torch stop and come back;
    - nothing scans twice;
    - the screen stays awake on the door.
22. **Navigation and rotation.** The Android back button works on every screen. Rotating the phone keeps it portrait.
23. **iPad.** If you have one, check the iPhone app is usable on it.

---

## Open checks before the first submission

- **Encryption export answer.** The app declares no non-exempt encryption (`usesNonExemptEncryption: false`). Its on-device encryption uses the phone's own crypto (Apple CryptoKit on iOS, Android's built-in `javax.crypto`), with no bundled crypto library. Have counsel confirm.
- **Privacy manifest.** After the first `eas build`, check App Store Connect for privacy-manifest warning emails, and add any category Apple names.
- **Android barcode reader.** Confirmed: ML Kit with the built-in model (`com.google.mlkit:barcode-scanning`). Its diagnostics are declared in part 4. Optional: expo-camera also includes Google's code-scanner and document-scanner modules, which the app doesn't use. An engineer can turn them off with gradle properties (for example `expo.camera.document-scanner-enabled=false`).
- **Android permissions.** After the first build, check the final permission list in Play Console's App bundle explorer. Expect CAMERA, INTERNET, ACCESS_NETWORK_STATE, VIBRATE, ACCESS_FINE_LOCATION and ACCESS_COARSE_LOCATION (the map, only while the app is open) and maybe biometric ones from secure storage. **No advertising ID** (`com.google.android.gms.permission.AD_ID` is blocked in `app.config.ts`), so Play Console's Advertising ID question is answered *No* *(form wording unverified)*. **No photo or storage permission** (READ_MEDIA_IMAGES, READ_EXTERNAL_STORAGE): Edit profile uses the system photo picker, which needs none.
- **Target API.** Google requires API 36 from 31 August 2026. Confirmed: the build targets 36.
- **The server first.** The app uses parts of the website's API that aren't live yet. Deploy the website from the same code, with its migrations, before submitting the app.
- **Account deletion is on.** Set `ACCOUNT_DELETION=1` in Vercel and redeploy, once the checks in `DEPLOYMENT.md` pass and before the store build: it's off until then, and Apple requires it. `https://sheltuh.com.au/account/delete` loads, and Me → Account → Delete account works in the build you submit.
- **App payments are on.** `APP_PAYMENT_SHEET=1` and the Stripe webhook events (`DEPLOYMENT.md`). Without them the app sends buyers to the website to pay.

## Questions for counsel

1. Does the Privacy Act bind Sheltüh (the small business exemption, including "trading in personal information")? Are the app section of the policy and the collection notices adequate?
2. Which countries must the policy name for overseas disclosure (Vercel, PostHog, Stripe, Supabase in Sydney, the email provider)?
3. On account deletion, what must we keep, and for how long: orders and tax records, refunds and consumer-law claims, payouts, check-in logs?
4. Shared organiser logins at the door can reach buyers' names and emails on the website. What are our obligations, and should the terms forbid sharing logins?
5. Encryption export: any classification or reporting under US rules or Australia's Defence Trade Controls Act?
6. EU trader status under the Digital Services Act, or limit distribution to Australia?
7. Is Apple's standard licence enough, or do we need app terms? Do our terms give us the right to show organisers' content in the app?
8. What contact details must the support page publish?
9. Google sign-in gives Sheltüh the account's profile photo URL (a link to an image Google hosts), which Supabase keeps with the account though the app never shows or uses it. Must the App Store label and Play's Data safety declare it as a photo, or should Sheltüh stop keeping it?

10. Are people's searches "collected" for the stores' forms, given that they reach our server but aren't saved to an account?
11. The app now sells tickets and shows members to each other. Do the terms and privacy policy cover both, for the app as well as the site?
12. Checkout's "Show me as going" switch is **on by default** for a buyer who has a Who's going profile (the owner's decision). Is that fair consent under the Privacy Act (APP 6), or should it start off?
13. Is an 18+ rule on Who's going profiles enough, given that people under 18 can buy tickets to all-ages events?
14. The website's privacy policy doesn't yet name the cover photo, interests, Spotify and other profile links, or reports about events. What should it say before the app ships them?

## Sources (checked 2 December 2026, for the door-only version)

- Apple App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/
- Offering account deletion: https://developer.apple.com/support/offering-account-deletion-in-your-app/
- App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Required reason APIs: https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api
- Encryption export: https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations
- Screenshot specifications: https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications
- Screenshot specifications, re-read 29 December 2026 for the 6.9" size: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
- Age ratings: https://developer.apple.com/help/app-store-connect/reference/age-ratings-values-and-definitions
- D-U-N-S: https://developer.apple.com/help/account/membership/D-U-N-S/
- Unlisted distribution: https://developer.apple.com/support/unlisted-app-distribution/
- EU trader requirements: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements
- Human Interface Guidelines, Privacy: https://developer.apple.com/design/human-interface-guidelines/privacy
- Android target API level: https://developer.android.com/google/play/requirements/target-sdk
- Android Data safety guidance: https://developer.android.com/privacy-and-security/declare-data-use
- Google personal-account testing rule *(unverified)*: https://support.google.com/googleplay/android-developer/answer/14151465
- Google account deletion rule *(unverified)*: https://support.google.com/googleplay/android-developer/answer/13327111
