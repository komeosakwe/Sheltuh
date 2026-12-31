# Publishing the Sheltüh door app

This guide covers getting the door check-in app (`mobile/`) into the App Store and Google Play. It's written for the owner. Steps marked **(engineer)** need someone who can run commands in `mobile/`.

**What the app is.** It's a ticket scanner for approved organisers at their event's door. Organisers sign in, pick an event, and scan or type ticket codes. There's an optional Offline door. The app sells nothing and has no sign-up: accounts are made and approved on sheltuh.com.au. Buyers' tickets stay on the web for now.

This was checked against Apple's pages on 2 December 2026. Google's and Expo's help pages couldn't be read when this was written, so points from them are marked *unverified*. Recheck those before relying on them. This isn't legal advice: see "Questions for counsel" at the end.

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
3. **(engineer)** Add the three public values to the **production** EAS environment (plain-text visibility), exactly as `mobile/README.md` says:
   - `EXPO_PUBLIC_API_ORIGIN=https://sheltuh.com.au`
   - the Supabase URL
   - the **publishable** key

   Never add a secret key. A production build refuses anything else.

   For Continue with Apple and Google, add their values too (`DEPLOYMENT.md`, "Continue with Apple and Google in the app"). Without them the app offers email sign-in only.
4. **(engineer)** Run `npx eas-cli credentials`.
   - iOS: let EAS make the distribution certificate and provisioning profile. It asks you to sign in to Apple.
   - Android: let EAS make the upload keystore.
   - For `eas submit`, add a Google Play service-account key. Keep the key file out of git.
5. **Sign in with Apple capability.** Every iOS build has the Sign in with Apple entitlement (the `expo-apple-authentication` plugin in `app.config.ts` adds it). EAS should turn the capability on for the App ID when it syncs capabilities *(unverified)*. After the first build, check developer.apple.com → Identifiers: `au.com.sheltuh.app` (and `au.com.sheltuh.app.dev`) have Sign in with Apple on.
6. **Guideline 4.8.** An iOS app that offers Google sign-in must also offer Sign in with Apple. A production build that lists `google` without `apple` in `EXPO_PUBLIC_AUTH_PROVIDERS` refuses to build. Android shows Google only: Apple's sign-in has no Android version in the app.

---

## 2. Decisions to make

1. **Bundle and package id: keep `au.com.sheltuh.app`.**
   - Neither store lets you change it after the first upload.
   - It's generic, so buyer features can join the same app later.
   - Never submit the development id, `au.com.sheltuh.app.dev`.
2. **Store name and subtitle.** Recommended:
   - Name: **Sheltüh Door**.
   - Subtitle: **Ticket check-in for organisers** (30 characters, the limit).

   The name tells people at once that this isn't the app for buying tickets. You can rename it when buyer features arrive. The name under the icon on the phone stays "Sheltüh" unless you want "Sheltüh Door" there too.
3. **Category.** Apple: **Business** as primary, **Productivity** as secondary. Google: **Business**.
4. **Age rating.** The app has no user content, chat, ads, web browser, gambling, location sharing or mature themes.
   - **Apple:** answer **None** or **No** to everything. That includes "Unrestricted Web Access": the app only opens our own pages, in the phone's browser. Expect **4+**.
   - **Google:** answer the same way, and set the **target audience to 18 and over**. Organisers are adults, and this keeps the app outside Google's children's rules.
5. **Support URL: `https://sheltuh.com.au/help`.** It gets a "Sheltüh Door app" section with the support email. Apple says the support page must lead to real contact details.
6. **Marketing URL (optional): `https://sheltuh.com.au`.**
7. **Privacy policy URL: `https://sheltuh.com.au/privacy`.** It gets an app section. Both stores require a privacy policy.
8. **Where to sell.** Recommended: **Australia only** for the first release, **Free**.
9. **Public or unlisted (Apple).** Unlisted apps are reachable only by a direct link, and still go through review. Recommended: list it publicly, so organisers can find it by searching "Sheltüh".

---

## 3. Store listing drafts

These are in plain English. Apple doesn't allow other platforms' names in iOS text, so the iOS version says VoiceOver and the Play version says TalkBack. Don't put prices or the booking fee in any store text, because Apple doesn't allow pricing in metadata.

**App name (both):** Sheltüh Door

**Apple subtitle (30 max):** Ticket check-in for organisers

**Google short description (80 max):**
Check people in at your event's door. For organisers who sell on Sheltüh.

**Apple promotional text (170 max):**
Doors open soon? Scan tickets in seconds, watch the count climb, and keep the door moving when the signal drops. Built for organisers who sell on Sheltüh.

**Apple keywords (100 bytes max):**
`sheltuh,ticket,scanner,check-in,event,organiser,organizer,guest,list,entry,venue,gig,festival,club`

**Full description (4,000 max):**

> Doors open soon. Sheltüh Door is the check-in scanner for organisers who sell tickets on Sheltüh.
>
> Sign in with your Sheltüh organiser account, pick tonight's event and point your phone at a ticket's QR code. You get a clear answer straight away:
>
> • LET IN, in green, with a buzz.
> • DON'T LET IN, in red, with the reason, like already checked in or a ticket for another event.
> • NOT VERIFIED, in amber, when Sheltüh can't be reached.
>
> BUILT FOR THE DOOR
> • Scan QR codes with the rear camera, or type a code when a screen won't scan.
> • See how many people are in, by ticket type, as the night goes.
> • Torch for paper tickets in dark rooms.
> • Already checked in? See when, and undo a mistake with a short reason.
> • The screen stays awake while the door is open.
>
> KEEP GOING WHEN THE SIGNAL DROPS
> Turn on Offline door before doors open. If Sheltüh can't be reached, you can choose to let someone in, and the app checks their ticket as soon as you're back online. This phone remembers the codes it scanned, so it refuses a copy of a ticket it already let in. Anything that doesn't check out waits for you under Needs review.
>
> PRIVATE BY DESIGN
> • The camera reads the QR code on your phone. Nothing is recorded: only the ticket code is sent to check it.
> • Codes kept for Offline door are encrypted on this phone, cut down 24 hours after they're checked with Sheltüh, and wiped when you sign out.
> • No ads. No tracking.
> • Works with VoiceOver and large text.
>
> WHO IT'S FOR
> Organisers Sheltüh has approved. You need a Sheltüh organiser account to sign in, so sign your door phones in yourself. Want to sell tickets on Sheltüh? Apply at sheltuh.com.au.
>
> GOING TO AN EVENT?
> You don't need this app. Tickets are bought on sheltuh.com.au and arrive by email, with a QR code to show at the door.
>
> Questions? Email support@sheltuh.com.au.

---

## 4. Privacy answers

These come from the app's code, so recheck them whenever the app changes.

The camera picture never leaves the phone: only the decoded ticket code is sent. Both stores say data handled only on the device isn't "collected".

### App Store privacy label

1. **Data used to track you:** None. **Tracking:** No.
2. **Data linked to you.** All of it is for **App Functionality** only, and none of it is used for tracking.

| Apple category | What it is in our app |
| --- | --- |
| Contact Info → Email Address | Your sign-in email (sign-in and password reset) |
| Identifiers → User ID | Your Sheltüh account id, saved with every check-in |
| User Content → Other User Content | Ticket codes you scan or type, and reasons you give for an undo |
| Usage Data → Other Usage Data | Which account checked each ticket in, and when |
| Contact Info → Name | **Only when the build offers Continue with Google** (`EXPO_PUBLIC_AUTH_PROVIDERS` lists `google`): Google's sign-in gives Sheltüh the account's name, which Supabase keeps with the account |

   Google's sign-in also gives the account's profile photo URL, which Supabase keeps too. The app never shows or uses it. Whether that's a photo "collected" for the label is a question for counsel (below); until answered, it isn't declared. Continue with Apple asks Apple for the email only, so it adds nothing.
3. **Not collected:** name (unless Google sign-in is on), phone, location, photos or videos, contacts, purchases, device ID, crash or performance data (the app has no crash or analytics tools), browsing and search history.
4. Check that the app's built-in privacy manifest (`privacyManifest` in `mobile/app.config.ts`) lists the same types: the four above, plus Name when Google sign-in is on (it's added automatically then). Other Usage Data is added by the store fixes PR (#129), so merge that before you build.

### Google Play Data safety *(form wording unverified)*

1. **Collects or shares required user data?** Yes.
2. **All encrypted in transit?** Yes: store builds only use https.
3. **Collected, and none of it shared.** Supabase and Vercel only process it for us, which doesn't count as sharing. None of it is optional.
   - Personal info → **Email address**: app functionality, account management.
   - Personal info → **User IDs**: app functionality, account management.
   - App activity → **Other user-generated content** (ticket codes, undo reasons): app functionality.
   - App activity → **Other actions** (check-in records linked to your account): app functionality.
   - Personal info → **Name**, only when the build offers Continue with Google: app functionality, account management. Google's sign-in gives the account's name, and Supabase keeps it. The profile photo URL it also gives is a counsel question (below); until answered, it isn't declared.
4. **Also collected, by Google's barcode reader (Android only).**
   - The Android app reads QR codes with Google's ML Kit, using the model built into the app.
   - Google's ML Kit data-disclosure page says ML Kit sends diagnostics to Google, even with the built-in model: device information, app package and version, performance and error metrics.
   - So also declare **App info and performance → Diagnostics** and **Device or other IDs** as collected, for **analytics** (the purpose Google gives), encrypted in transit and not shared.
   - Check the current wording at developers.google.com/ml-kit/android-data-disclosure before filling in the form *(not read for this guide)*.
   - The camera picture itself still never leaves the phone.
5. **Not collected:** photos and videos, location, contacts, financial info, messages.
6. **Can users ask for deletion?** Yes. Give `https://sheltuh.com.au/account/delete`.

The web privacy policy gets a matching "Sheltüh Door app" section, so the policy, the label and the Data safety form all say the same thing.

---

## 5. Screenshots

1. **iPhone only.** The app is phone-only (`supportsTablet: false`), so no iPad screenshots are needed. Apple may still try it on an iPad, where it runs as an iPhone app, so check that too.
2. **Apple, required:** at least one screenshot for **iPhone with Dynamic Island**, at **1206 × 2622** or **1179 × 2556**, portrait. That's an iPhone 16 or 17 Pro or a 6.1-inch base model.
3. **Apple, recommended:** also a large set at **1320 × 2868** (Pro Max).
4. **Both sets:** 1 to 10 screenshots per size, PNG or JPEG, no transparency.
5. **Google Play** *(unverified)*: at least 2 phone screenshots, a **512 × 512 icon** and a **1024 × 500 feature graphic**.
6. **What to show.** Use the test organiser and test event only, with no real names, emails or codes. Apple rejects a set that's only the sign-in screen.
   1. The event list, with the test event under "On now".
   2. A green **LET IN** result.
   3. A red **DON'T LET IN, Already checked in**, with Undo check-in.
   4. The counts by ticket type.
   5. The amber **NOT VERIFIED**, with "Let in, check later" and the Offline door switch.
   6. Needs review.
7. **Captions** are optional. Use Instrument Sans. Use Bootzy only if its licence covers store graphics.

---

## 6. The demo account for review

Apple needs a working sign-in that "must not expire", with the back end on. Google asks for the same under "App access". **Without this the app will be rejected.**

1. **Make a test organiser account** on sheltuh.com.au, for example appreview@sheltuh.com.au. Verify its email and approve it as an organiser. Don't make it an admin.
2. **Publish a free test event** called "App Review test event (not a real event)", with Sheltüh tickets.
   - The app only shows an event from **12 hours before it starts until it ends**. Make it start before you submit and end at least **4 weeks** later.
   - Otherwise the reviewer sees "No doors open right now", and the app is rejected.
3. **Claim 4 free test tickets** to an inbox you control. Free tickets are limited to 4 per email address per event, and `+` aliases count as the same address. If you want more, claim another 4 with a second, different address you control. Then set the capacity so the event shows sold out, so the public can't book it. Sold-out events still show in the app.
4. **Share the tickets:** put the QR images on a private page and list the codes in the notes. Reviewers can type a code instead of scanning.
5. **Before every submission:**
   - Check the test event is still on in the app. If it has ended, or ends within 4 weeks, move its end date or make a new one, and update the event name, codes and date in the review notes below.
   - Undo any check-ins on the test tickets.
6. **During review:**
   - Don't change the test account's password.
   - Don't use "sign out everywhere" on the website. Both would sign every phone out.
   - Keep Supabase CAPTCHA **off**, or app sign-in fails.
7. **Paste this** into App Review notes (Apple) and App access instructions (Google), filling in the brackets:

> Sheltüh Door is a ticket check-in scanner for event organisers who sell tickets on sheltuh.com.au (Australia). Accounts are created and approved on the website. The app only signs in, and it has no purchases.
>
> Demo account (approved organiser, test data only): [email] / [password]
>
> 1. Sign in. Under "On now", open "App Review test event (not a real event)".
> 2. Tap Continue and allow the camera. Scan the QR codes at [link], or type a code under the camera.
>    - [CODE-1]: LET IN.
>    - Scan [CODE-1] again after 3 seconds: DON'T LET IN, Already checked in. Tap Undo check-in and give any reason of 3 or more characters.
>    - A made-up code, e.g. ABCD-EFGH: DON'T LET IN.
> 3. Offline: turn on "Offline door", then Airplane Mode, and scan [CODE-2]: NOT VERIFIED, with "Let in, check later". Turn Airplane Mode off and it syncs within seconds.
>
> The camera only reads QR codes. Nothing is recorded or uploaded except the decoded ticket code. Ticket buyers use the website, not this app. The test event runs until [date]. Contact: [name, phone, support@sheltuh.com.au].

If the build offers Continue with Apple and Google, add:

> Sign in with Apple and Sign in with Google are on Me → Sign in and Create an account, and on the sheet that opens when you save an event while signed out (Google only on Android). They sign in to an existing Sheltüh account or create a new one. Door check-in needs the demo account above: its sign-in is email and password only.

---

## 7. Account deletion

1. **Can people make accounts in the app?** Yes. Fans can create an account in the app (Me → Create an account), and Continue with Apple or Google creates one for someone new.
2. **Apple.** Guideline 5.1.1(v) requires apps that support account creation to let people start deleting their account in the app. Apple's guidance also says deletion shouldn't need an email to support.
3. **Google** *(unverified)*. Apps that send people to make an account outside the app must give a **web deletion address** in Data safety. Our "For approved organisers" screen links to the website's organiser application, so we treat this as applying.
4. **What we provide:**
   - `https://sheltuh.com.au/account/delete`. It explains deletion, lets a signed-in person request it there, and says what's deleted, what's kept and for how long.
   - A **Delete your account** link in the app, on the About and legal screen.
   - That address in Google's Data safety form and in the privacy policy.
5. **Blockers before submitting a build with Continue with Apple or Google:**
   - **Apple token revocation.** Apple requires an app with Sign in with Apple to revoke the account's Apple authorisation when it's deleted, and Supabase doesn't. The server side is built with account deletion (`supabase-setup.md`, "Account deletion"), and needs its two Vercel values.
   - **The app's delete screen with a Google or Apple re-authentication.** An account made with Apple or Google has no password, so a password-only check would stop them deleting in the app. Not built yet.
   - iOS waits for both. Android waits for the re-authentication, unless the owner accepts that Google-only accounts first set a password with "Forgot password?" (Google's wording not checked).

---

## 8. Build and submit

**(engineer)** Run these in `mobile/` after committing. `eas.json` refuses uncommitted work.

1. **Build both apps:** `npx eas-cli build --platform all --profile production`.
   - EAS raises the build numbers itself.
   - The build stops if the public values are wrong or don't point at https://sheltuh.com.au.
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

Use a production or TestFlight build, not Expo Go or the "Sheltüh Dev" build, and test accounts and tickets only.

1. **Launch.** The app opens straight to sign-in, with no developer menu or launcher, and shows the orange Ü icon and splash.
2. **Sign-in.**
   - A wrong password, an unverified email, and "Forgot password?" with an emailed code.
   - The password keychain offers email and password together.
   - On reset, "New password" offers a strong password, and the one-time code autofills from Mail.
   - If the build offers Continue with Apple and Google: the smoke tests in `supabase-setup.md`, "Sign in with Google and Apple in the app".
3. **Links.** About and legal: the Privacy, Terms, Help and Delete your account links open the browser.
4. **Camera permission.**
   - The prompt appears only after you open an event and tap Continue.
   - **Deny it:** typing codes still works, and "Open Settings" works.
   - Allow it in Settings and come back: the scanner starts.
   - Android: try "Only this time".
5. **Scanning.**
   1. A **valid** ticket: LET IN, with a buzz, and the count goes up.
   2. A **made-up** code: DON'T LET IN.
   3. The same valid ticket again after 3 seconds: **Already checked in**, with Undo.
   4. **Undo** with a short reason, then scan again: LET IN.
6. **Camera controls.** Torch on and off. Stop and start the camera.
7. **Offline door.**
   - Turn on Offline door, then Airplane Mode, and scan: amber NOT VERIFIED.
   - "Let in, check later", then scan the same code again: it's refused on this phone.
   - Airplane Mode off: it syncs within seconds.
   - A ticket already used elsewhere appears under Needs review.
8. **Opening offline.** Start the app in Airplane Mode while signed in: "Couldn't reach Sheltüh" with Try again, not sign-in.
9. **Signing out.** Sign out with a let-in still waiting: the warning gives the count. After signing in again, nothing from before shows.
10. **Keyboard on the smallest phone you have** (an iPhone SE, a small Android on Android 15 or 16):
    - The focused field stays above the keyboard on sign-in, reset and "Type a code".
    - The camera and its Torch and Stop controls don't jump.
    - After Go, the keyboard closes and the result shows over the camera. Check this with the offline banner up and at large text too.
    - Dragging dismisses the keyboard, and pull-to-refresh still works.
    - Android: no double gap above the keyboard.
    - The undo sheet rises with the keyboard. Check carefully on Android.
11. **External keyboard.**
    - Enter submits sign-in, reset, the code and the undo reason.
    - Tab order on sign-in is Email → Password → Forgot → Sign in.
    - With a hardware keyboard on iOS, the code field shouldn't lose focus after every code.
12. **Dark and light mode:** every screen is readable.
13. **Largest text size:** results and buttons still fit.
14. **VoiceOver and TalkBack.**
    - Sign in, open an event, and hear a result read out.
    - The result stays until dismissed, and focus returns to the code field after a typed code.
    - There's no focus trap in the undo sheet.
15. **Backgrounding.** Put the app in the background mid-scan and with a result showing:
    - the camera and torch stop and come back;
    - nothing scans twice;
    - the screen stays awake on the door.
16. **Navigation and rotation.** The Android back button works on every screen. Rotating the phone keeps it portrait.
17. **iPad.** If you have one, check the iPhone app is usable on it.

---

## Open checks before the first submission

- **Encryption export answer.** The app declares no non-exempt encryption (`usesNonExemptEncryption: false`). Its on-device encryption uses the phone's own crypto (Apple CryptoKit on iOS, Android's built-in `javax.crypto`), with no bundled crypto library. Have counsel confirm.
- **Privacy manifest.** After the first `eas build`, check App Store Connect for privacy-manifest warning emails, and add any category Apple names.
- **Android barcode reader.** Confirmed: ML Kit with the built-in model (`com.google.mlkit:barcode-scanning`). Its diagnostics are declared in part 4. Optional: expo-camera also includes Google's code-scanner and document-scanner modules, which the app doesn't use. An engineer can turn them off with gradle properties (for example `expo.camera.document-scanner-enabled=false`).
- **Android permissions.** After the first build, check the final permission list in Play Console's App bundle explorer. Expect CAMERA, INTERNET, ACCESS_NETWORK_STATE, VIBRATE and maybe biometric ones from secure storage.
- **Target API.** Google requires API 36 from 31 August 2026. Confirmed: the build targets 36.
- **Version number.** Consider `1.0.0` for the first public release. The config says `0.1.0`.
- **Account deletion is live.** Both come from separate PRs (#129 and #130), so check them on the live site and in the build you submit:
  - `https://sheltuh.com.au/account/delete` loads, and a signed-in person can request deletion there.
  - The app's About and legal screen has **Delete your account**, and it opens that page.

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

## Sources (checked 2 December 2026)

- Apple App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/
- Offering account deletion: https://developer.apple.com/support/offering-account-deletion-in-your-app/
- App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Required reason APIs: https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api
- Encryption export: https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations
- Screenshot specifications: https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications
- Age ratings: https://developer.apple.com/help/app-store-connect/reference/age-ratings-values-and-definitions
- D-U-N-S: https://developer.apple.com/help/account/membership/D-U-N-S/
- Unlisted distribution: https://developer.apple.com/support/unlisted-app-distribution/
- EU trader requirements: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements
- Human Interface Guidelines, Privacy: https://developer.apple.com/design/human-interface-guidelines/privacy
- Android target API level: https://developer.android.com/google/play/requirements/target-sdk
- Android Data safety guidance: https://developer.android.com/privacy-and-security/declare-data-use
- Google personal-account testing rule *(unverified)*: https://support.google.com/googleplay/android-developer/answer/14151465
- Google account deletion rule *(unverified)*: https://support.google.com/googleplay/android-developer/answer/13327111
