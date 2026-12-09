import { Platform } from "react-native";
import { socialSignInEnv, type SocialSignInEnv } from "~/config/env";
import { parseAuthProviders, type OAuthProvider } from "~/shared";
import { PROVIDER_NAMES } from "./social-sign-in";

/**
 * The words around "Continue with Apple" and "Continue with Google" (docs/design/app-fan-b1.md §5.10a, §6.10), each
 * naming only the providers this phone offers (`offered`, in button order: useOfferedProviders). Failures are
 * auth-errors.ts socialSignInErrorCopy.
 */

/** "Apple or Google", or the one offered. */
export function providerNames(offered: readonly OAuthProvider[]): string {
  return offered.map((provider) => PROVIDER_NAMES[provider]).join(" or ");
}

/** Under the buttons on Sign in and Create an account. */
export function providerNote(offered: readonly OAuthProvider[]): string {
  return `${providerNames(offered)} signs you in, or creates your account if you’re new.`;
}

/** The sign-in prompt's privacy line's lead (LegalNote): the sheet has no form, so it's said here, once. */
export function providerLegalLead(offered: readonly OAuthProvider[]): string {
  return `${providerNote(offered)} By continuing you agree to Sheltüh’s`;
}

/** Whether the build's flag lists Apple (on Android, where it's never offered, the help says how in). */
export function appleListed(env: SocialSignInEnv = socialSignInEnv): boolean {
  return parseAuthProviders(env.authProviders).includes("apple");
}

/**
 * The fan sign-in's password help, when a provider is offered: an account made with one has no password. On Android
 * an Apple account (made on an iPhone or the website) can set one with “Forgot password?”.
 */
export function providerPasswordHelp(
  offered: readonly OAuthProvider[],
  platform: string = Platform.OS,
  listsApple: boolean = appleListed(),
): string | undefined {
  if (offered.length === 0) return undefined;
  const help = `Signed up with ${providerNames(offered)}? Use the button above.`;
  if (platform === "android" && listsApple && !offered.includes("apple")) return `${help} With Apple? Tap “Forgot password?” to set one.`;
  return help;
}

/** A wrong email or password, when a provider is offered (the account may have been made with it). */
export function wrongPasswordWithProviders(offered: readonly OAuthProvider[]): string {
  return `That email and password don’t match. If you signed up with ${providerNames(offered)}, use that button above.`;
}

/**
 * The door's sign-in has no provider buttons: door phones are often shared, and a Google sign-in can leave the
 * organiser's Google account on the phone. One line steers those accounts to a password instead.
 */
export function doorProviderPointer(offered: readonly OAuthProvider[]): string {
  return `Signed up with ${providerNames(offered)}? On a shared phone, set a password with “Forgot password?” and sign in with email here.`;
}
