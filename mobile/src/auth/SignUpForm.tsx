import { useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { emailError, passwordError } from "~/shared";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { LegalNote } from "~/ui/LegalNote";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { signUpErrorCopy, type AuthField } from "./auth-errors";
import { useAuth } from "./AuthProvider";

type Field = "email" | "password";

interface Props {
  /** The account is made and its code emailed: on to the code step, with the address. */
  onCodeSent: (email: string) => void;
  onSignIn: () => void;
  /** Create account was tapped (or the keyboard's go): the provider buttons above clear their error. */
  onSubmit?: () => void;
}

/** The web's password rules (lib/auth/password-rules.ts), in a sentence. Stays under the field with an error. */
export const PASSWORD_HELP = "At least 8 characters, with an uppercase letter, a lowercase letter and a number.";

/**
 * Making an account, as the web's sign-up (components/auth/SignupForm.tsx): an email and a password that meets the
 * web's rules (lib/auth/password-rules.ts), checked here before Supabase is called; then Supabase emails a code that
 * confirms the address (VerifyEmailForm). The privacy line sits under the button, as on the web. On any error, focus
 * goes to the first marked field and the error is said.
 */
export function SignUpForm({ onCodeSent, onSignIn, onSubmit }: Props) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthField[]>([]);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  useAnnouncement(error ?? fieldErrors.email ?? fieldErrors.password);

  const edit = (field: Field, set: (value: string) => void) => (value: string) => {
    set(value);
    if (fieldErrors[field]) setFieldErrors((current) => ({ ...current, [field]: undefined }));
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
    const invalid = { email: emailError(email), password: passwordError(password, "Enter a password") };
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
        help={PASSWORD_HELP}
        error={fieldErrors.password}
        formError={inForm("password")}
      />
      {error ? (
        <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      <Button label="Create account" busyLabel="Creating account…" variant="signal" hug busy={busy} onPress={() => void submit()} />
      <LegalNote />
      <TextLink label="Already have an account? Sign in" onPress={onSignIn} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
});
