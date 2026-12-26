/**
 * The Sheltüh app's store listings (mobile/), where organisers get Door check-in. They aren't live yet, so both links
 * are null and /help says it's coming. Set each to its listing's https URL once it's published (App Store:
 * apps.apple.com/…; Google Play: play.google.com/store/apps/details?id=au.com.sheltuh.app, mobile/app.config.ts
 * APP_ID); /help then links to it.
 */
export const APP_STORE_LINKS: { appStore: string | null; googlePlay: string | null } = {
  appStore: null,
  googlePlay: null,
};
