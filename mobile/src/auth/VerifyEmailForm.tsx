import { useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { emailError } from "~/shared";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { confirmSignUpErrorCopy, resendSignUpCodeErrorCopy, type AuthField } from "./auth-errors";
import { useAuth } from "./AuthProvider";

type Field = "email" | "code";

interface Props {
  /** The address the code went to (sign-up's, or a sign-in refused for an unconfirmed email). */
  initialEmail?: string;
  onBack: () => void;
  /** The code was accepted (a signed-in account confirming its email: the screen closes itself). */
  onConfirmed?: () => void;
  /** The way back's words ("Back to sign in"). */
  backLabel?: string;
  /**
   * A code was emailed just now (sign-up, or Send code). Otherwise (a sign-in refused for an unconfirmed email) the
   * screen doesn't claim one was: it asks for the code already emailed, or a new one.
   */
  codeJustSent?: boolean;
}

const NEW_CODE_SENT = "New code sent.";
/** Supabase emails codes of 6 to 10 digits (§6.12): nothing longer can be typed. */
export const CODE_MAX_LENGTH = 10;

/**
 * Confirming a new account's email with the emailed code, as the web's /verify (components/auth/VerifyForm.tsx):
 * the code confirms the address and signs the account in (the screen then takes the fan back). "Send a new code"
 * emails another to the address in the field.
 */
export function VerifyEmailForm({ initialEmail = "", onBack, onConfirmed, backLabel = "Back to sign in", codeJustSent = false }: Props) {
  const auth = useAuth();
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthField[]>([]);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const codeRef = useRef<TextInputInstance>(null);
  useAnnouncement(error ?? fieldErrors.email ?? fieldErrors.code ?? sent);

  const edit = (field: Field, set: (value: string) => void) => (value: string) => {
    set(value);
    if (fieldErrors[field]) setFieldErrors((current) => ({ ...current, [field]: undefined }));
    if (error && errorFields.includes(field)) clear();
  };

  function clear() {
    setError(null);
    setErrorFields([]);
    setSent(null);
  }

  function showError(fields: AuthField[], message: string) {
    setError(message);
    setErrorFields(fields);
    if (fields.includes("email")) emailRef.current?.focus();
    else if (fields.includes("code")) codeRef.current?.focus();
  }

  async function confirm() {
    if (busy) return;
    clear();
    const invalid: Partial<Record<Field, string>> = {
      email: emailError(email),
      code: code.trim() ? undefined : "Enter the code",
    };
    setFieldErrors(invalid);
    if (invalid.email) return emailRef.current?.focus();
    if (invalid.code) return codeRef.current?.focus();
    setBusy(true);
    try {
      // Confirming also signs the account in: the screen goes back once it has.
      await auth.confirmSignUp(email.trim(), code.trim());
      onConfirmed?.();
    } catch (err) {
      const copy = confirmSignUpErrorCopy(err);
      showError(copy.fields, copy.message);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (resending) return;
    clear();
    const invalid = emailError(email);
    setFieldErrors({ email: invalid });
    if (invalid) return emailRef.current?.focus();
    // The address the code goes to: an edit made meanwhile mustn't change it.
    const address = email.trim();
    setResending(true);
    try {
      await auth.resendSignUpCode(address);
      setEmail(address);
      setSent(NEW_CODE_SENT);
    } catch (err) {
      const copy = resendSignUpCodeErrorCopy(err);
      showError(copy.fields, copy.message);
    } finally {
      setResending(false);
    }
  }

  const inForm = (field: Field) => (errorFields.includes(field) && error ? error : undefined);

  return (
    <View style={styles.form}>
      <AppText tone="muted">
        {codeJustSent ? "We’ve emailed you a code. Enter it here to confirm your email." : "Enter the code we emailed you, or send a new one."}
      </AppText>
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
        onSubmitEditing={() => codeRef.current?.focus()}
        submitBehavior="submit"
        error={fieldErrors.email}
        formError={inForm("email")}
      />
      <TextField
        ref={codeRef}
        label="Code"
        value={code}
        onChangeText={edit("code", setCode)}
        keyboardType="number-pad"
        maxLength={CODE_MAX_LENGTH}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        returnKeyType="go"
        submitBehavior="blurAndSubmit"
        onSubmitEditing={() => void confirm()}
        error={fieldErrors.code}
        formError={inForm("code")}
      />
      {error ? (
        <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      {/* Said by useAnnouncement above (iOS has no live regions): not a live region too, or Android says it twice. */}
      {sent ? <AppText variant="bodyS">{sent}</AppText> : null}
      <Button label="Confirm email" busyLabel="Confirming…" variant="signal" hug busy={busy} onPress={() => void confirm()} />
      <TextLink label={resending ? "Sending…" : "Send a new code"} role="button" busy={resending} onPress={() => void resend()} />
      <TextLink label={backLabel} onPress={onBack} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
});
