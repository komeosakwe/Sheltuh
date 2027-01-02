[Architecture index](README.md)

## Marketing analytics

Owner request: measure where signups and sales come from. No new vendor and no
ad pixels: it is PostHog (above) with campaign tags on links.

- **Campaign attribution.** PostHog's automatic campaign capture is on: each
  event carries `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`,
  `utm_term`, and for the first visit the person/event properties
  `$initial_utm_*` and `$initial_referring_domain`. The sanitiser keeps exactly
  those five `utm_*` parameters on every route (so they survive on
  `/checkout/*` and `/auth/*` too) and nothing else from the query string;
  a value is kept only in the shape the Campaign links page makes
  (`campaignParamValue`: lower case letters, digits, `-` and `_`, at most 50
  characters; upper case is lowered; not an `ord_…`, uuid or long hex id), in
  URLs and in PostHog's `utm_*`, `$initial_utm_*` and `$session_entry_utm_*`
  properties (also in `$set` and `$set_once`): a crafted link with an email
  address or a token in `utm_campaign` has that parameter dropped whole.
  PostHog's `mask_personal_data_properties` does **not** cover `utm_*` (its list
  is click ids plus our `PERSONAL_QUERY_PARAMS`), so this rule is the defence;
  the visitor's own browser storage (`$initial_person_info`) can still hold the
  raw address they opened, which is never sent as it is. Click ids (`gclid`,
  `fbclid`, …) are denied. In-app browsers become `in_app_browser`; an
  organiser's tracking link (`?ref=`, see "Organiser analytics") becomes
  `tracking_ref` for the visit (only a well-formed code, `parseTrackingRef`).
- **Revenue on conversions.** `order_completed.value_aud` (what the buyer paid,
  in dollars, booking fee and Support Sheltüh included, 0 for free) and
  `sign_up_completed.signup_method`. Sum `value_aud` by source in PostHog; it
  is the buyer's total, not Sheltüh's fee income. No order id.
- **Admin "Campaign links"** (`/admin/campaign-links`,
  `components/admin/CampaignLinks.tsx`, `lib/campaign-links.ts`, linked from the
  admin hub's Manage list; not in the sub-nav, whose links already fill three
  rows at 320px). Pick Home, Map, an event (search by title or slug over
  the admin events list) or an organiser's page (search approved organisers);
  enter source, medium, campaign name and optionally content; it shows the full
  link, a Copy button and a QR code (`components/admin/CampaignQr.tsx`, using
  the existing encoder in `lib/qr/qrcodegen.ts`: no new dependency). Values are
  normalised the way analytics keeps them (lower case, hyphens, a–z 0–9 `_ -`,
  50 characters), with the saved form shown under the field. Purely
  client-side; nothing is stored. The origin is `NEXT_PUBLIC_SITE_URL`, else the
  page's own.
- **Paid-ad pixels: not added.** Meta Pixel / Conversions API, the Google Ads
  tag and the TikTok pixel send identifiers to the ad networks for ad targeting
  and are not "analytics" under our policy ("no ads"). Before the owner decides
  to add any, it needs: (1) a consent banner with opt-in before the tag loads
  (not just DNT/GPC) and a way to withdraw, which this site does not have today;
  (2) a Privacy Policy update naming each network, what it receives (page views,
  purchase value, hashed email if Conversions API is used), and that it is used
  for advertising; (3) a Content Security Policy and `connect-src` review (the
  checkout page's Report-Only policy would need their hosts); (4) a server-side
  Conversions API option so hashed buyer details never need to reach the browser;
  (5) organiser sign-off, since buyer data is organisers' data; (6) keeping the
  tags off `/checkout/*`, `/auth/*` and the emailed-link pages (among them `/tickets/accept`, whose
  fragment carries a sent ticket's token, and `/tickets/received/*`); (7) a legal check
  against the Privacy Act / APPs and the Spam Act for any email matching. Until
  then, UTM links plus PostHog answer "which campaign brought signups and sales".

