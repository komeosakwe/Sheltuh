import { useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { emailError } from "~/shared";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Checkbox } from "~/ui/Checkbox";
import { LegalLine } from "~/ui/LegalNote";
import { TextField } from "~/ui/TextField";
import { signUpErrorCopy, type AuthField } from "./auth-errors";
import { useAuth } from "./AuthProvider";
import { passwordMissing } from "./password-hint";

type Field = "email" | "password";

interface Props {
  /** The account is made and its code emailed: on to the code step, with the address. */
  onCodeSent: (email: string) => void;
  /** Create account was tapped (or the keyboard's go): the provider buttons above clear their error. */
  onSubmit?: () => void;
}

/** App v8 A2's opt-in, unticked until the person ticks it (Spam Act). */
export const WEEKLY_EMAIL_LABEL = "Send me what’s on each week";

/**
 * Making an account, as App v8 A2 draws it: email, password, the weekly-email opt-in, the terms line, then Create
 * account. The password must meet the web's rules (lib/auth/password-rules.ts), checked here before Supabase is
 * called, but they aren't shown up front: only after a submit fails does the field say what's missing, and it
 * updates as they type until the password is fine (owner decision, 19 Dec). Supabase then emails a code that confirms
 * the address (VerifyEmailForm). On any error, focus goes to the first marked field and the error is said.
 *
 * The opt-in isn't sent anywhere yet: no API stores marketing consent. It stays unticked by default and its value
 * goes nowhere until an endpoint records it with the account.
 */
export function SignUpForm({ onCodeSent, onSubmit }: Props) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthField[]>([]);
  const [busy, setBusy] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  useAnnouncement(error ?? fieldErrors.email ?? fieldErrors.password);

  const edit = (field: Field, set: (value: string) => void) => (value: string) => {
    set(value);
    // After a failed submit, the password's line keeps saying what's still missing, and goes once it's all there.
    if (field === "password" && fieldErrors.password && value) setFieldErrors((current) => ({ ...current, password: passwordMissing(value) }));
    else if (fieldErrors[field]) setFieldErrors((current) => ({ ...current, [field]: undefined }));
    if (error && (errorFields.length === 0 || errorFields.includes(field))) {
      setError(null);
      setErrorFields([]);
    }
  };

  async function submit() {
    if (busy) return;
    onSubmit?.();
    setError(null);
    setErrorFields([]);
    const invalid = { email: emailError(email), password: password ? passwordMissing(password) : "Enter a password" };
    setFieldErrors(invalid);
    if (invalid.email || invalid.password) {
      (invalid.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    const address = email.trim();
    setBusy(true);
    try {
      await auth.signUp(address, password);
      onCodeSent(address);
    } catch (err) {
      const copy = signUpErrorCopy(err);
      setError(copy.message);
      setErrorFields(copy.fields);
      if (copy.fields.includes("email")) emailRef.current?.focus();
      else if (copy.fields.includes("password")) passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  const inForm = (field: Field) => (errorFields.includes(field) && error ? error : undefined);

  return (
    <View style={styles.form}>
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
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        submitBehavior="blurAndSubmit"
        onSubmitEditing={() => void submit()}
        error={fieldErrors.password}
        formError={inForm("password")}
      />
      {error ? (
        <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      <View style={styles.weekly}>
        <Checkbox label={WEEKLY_EMAIL_LABEL} checked={weekly} onChange={setWeekly} />
      </View>
      <View style={styles.block}>
        <LegalLine />
        <View style={styles.buttonRow}>
          <Button label="Create account" busyLabel="Creating account…" variant="signal" hug busy={busy} onPress={() => void submit()} />
        </View>
      </View>
    </View>
  );
}

// A2: the fields and the opt-in 16 apart, the terms line 24 under them and the button 24 under it, centred.
const styles = StyleSheet.create({
  form: { rowGap: space(2) },
  // The box is 20 in a 48 target: pulled in so it sits 8 under the field, as drawn.
  weekly: { marginVertical: -space(1.5) },
  block: { rowGap: space(3), marginTop: space(1) },
  buttonRow: { alignItems: "center" },
});
