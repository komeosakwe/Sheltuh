/**
 * How long an emailed sign-up or reset code (and the sign-up email's Verify email link) works: 10 minutes, the
 * usual lifetime for an emailed one-time code (NIST SP 800-63B's limit for out-of-band codes). Supabase sets the real
 * lifetime ("Email OTP Expiration", Authentication → Sign In / Providers → Email): set it to 600 seconds to match
 * (docs/supabase-setup.md). The emails and the pages say this number, so change both together.
 */
export const EMAIL_CODE_MINUTES = 10;

/** "10 minutes". */
export const EMAIL_CODE_LIFETIME = `${EMAIL_CODE_MINUTES} minutes`;
