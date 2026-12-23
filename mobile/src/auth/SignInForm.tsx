import { useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { emailError } from "~/shared";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { LegalLine, LegalNote } from "~/ui/LegalNote";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { space } from "~/theme/tokens";
import { CONFIRM_EMAIL_FIRST, signInErrorCopy, type AuthField } from "./auth-errors";
import { useAuth } from "./AuthProvider";
import { providerPasswordHelp } from "./provider-copy";
import type { OAuthProvider } from "./social-sign-in";

interface Props {
  onForgotPassword: () => void;
  /** A line above the form, e.g. after a password reset. */
  notice?: string;
  /**
   * The app's own code step for an account whose email isn't confirmed yet (the fan side's): offered with the
   * error. Without it (the door), the error says where to confirm.
   */
  onConfirmEmail?: (email: string) => void;
  /**
   * The Apple or Google buttons above the form (fan sign-in only, when any is offered): the password's help points
   * to them, and so does a wrong password (an account made with one has no password). Without it, as before.
   */
  providers?: readonly OAuthProvider[];
  /** Sign in was tapped (or the keyboard's go): the provider buttons above clear their error. */
  onSubmit?: () => void;
  /**
   * The fan side's App v8 A3 wording: "Log in" on the button, and no privacy line under it (A3 has none: a log-in
   * collects nothing new, and A2's sign-up, where the account and its details are made, carries the Terms and
   * Privacy links). Without it (the door): "Sign in", with the privacy line.
   */
  fanLogIn?: boolean;
}

/**
 * Email and password sign-in (no sign-up in the app: accounts are made on sheltuh.com.au). Empty or malformed
 * fields are caught before Supabase is called; on any error, focus goes to the first marked field and the
 * error is said.
 */
export function SignInForm({ onForgotPassword, notice, onConfirmEmail, providers = [], onSubmit, fanLogIn = false }: Props) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<"email" | "password", string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthField[]>([]);
  // The address whose email isn't confirmed, while that's the error shown (for "Enter your code").
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  useAnnouncement(error ?? fieldErrors.email ?? fieldErrors.password);

  /** Typing in a field clears its own error, and a refused sign-in's error: it was about the old credentials. */
  const edit = (field: "email" | "password", set: (value: string) => void) => (value: string) => {
    set(value);
    if (fieldErrors[field]) setFieldErrors((current) => ({ ...current, [field]: undefined }));
    if (error) {
      setError(null);
      setErrorFields([]);
      setUnconfirmed(null);
    }
  };

  async function submit() {
    if (busy) return;
    onSubmit?.();
    setError(null);
    setErrorFields([]);
    setUnconfirmed(null);
    const missing = { email: emailError(email), password: password ? undefined : "Enter your password" };
    setFieldErrors(missing);
    if (missing.email || missing.password) {
      (missing.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    setBusy(true);
    try {
      await auth.signIn(email.trim(), password);
    } catch (err) {
      const copy = signInErrorCopy(err, { providers });
      const offerCode = copy.confirmEmail === true && onConfirmEmail !== undefined;
      setError(offerCode ? CONFIRM_EMAIL_FIRST : copy.message);
      setErrorFields(copy.fields);
      setUnconfirmed(offerCode ? email.trim() : null);
      if (copy.fields.includes("email")) emailRef.current?.focus();
      else if (copy.fields.includes("password")) passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  const inForm = (field: AuthField) => (errorFields.includes(field) && error ? error : undefined);

  return (
    <View style={styles.form}>
      {notice ? (
        <AppText accessibilityRole="text" variant="body">
          {notice}
        </AppText>
      ) : null}
      <TextField
        ref={emailRef}
        label="Email"
        value={email}
        onChangeText={edit("email", setEmail)}
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="username"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
        // Next goes straight to the password, keeping the keyboard up.
        submitBehavior="submit"
        error={fieldErrors.email}
        formError={inForm("email")}
      />
      <TextField
        ref={passwordRef}
        label="Password"
        value={password}
        onChangeText={edit("password", setPassword)}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        // Go puts the keyboard away and signs in, so the answer (or an error) isn't under it.
        submitBehavior="blurAndSubmit"
        onSubmitEditing={() => void submit()}
        help={providerPasswordHelp(providers)}
        error={fieldErrors.password}
        formError={inForm("password")}
      />
      <TextLink label="Forgot password?" onPress={onForgotPassword} />
      {error ? (
        <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      {unconfirmed !== null && onConfirmEmail ? <TextLink label="Enter your code" onPress={() => onConfirmEmail(unconfirmed)} /> : null}
      <Button
        label={fanLogIn ? "Log in" : "Sign in"}
        busyLabel={fanLogIn ? "Logging in…" : "Signing in…"}
        variant="signal"
        hug
        busy={busy}
        onPress={() => void submit()}
      />
      {/* Terms and privacy are in reach of every form that collects details: A2's own line on A3, which draws none. */}
      {fanLogIn ? <LegalLine lead="How we handle your details:" /> : <LegalNote />}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
});
