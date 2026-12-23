import { useEffect, useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { emailError } from "~/shared";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { LegalNote } from "~/ui/LegalNote";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { resetConfirmErrorCopy, resetRequestErrorCopy, type AuthField } from "./auth-errors";
import { useAuth } from "./AuthProvider";
import { passwordMissing } from "./password-hint";

type Field = "email" | "code" | "newPassword";

interface Props {
  /** The password is changed and the reset session ended: back to sign in. */
  onDone: () => void;
  onBack: () => void;
  /** Already in the email field (the signed-in account's, from Account). */
  initialEmail?: string;
}


/** The reset form's fields among an error's (a sign-in "password" isn't one of them). */
const formFields = (fields: readonly AuthField[]): Field[] => fields.filter((field): field is Field => field !== "password");

/**
 * Password reset by emailed code, the web's flow (components/auth/ForgotPasswordForm.tsx): send a code to the
 * address, then type the code and a new password. The code signs in for a moment, the password is set on that
 * session, and it's ended, so they sign in with the new one. A password Supabase refuses keeps the checked code:
 * the retry sends only the new password. Leaving the screen, or "Send a new code", ends the code's session.
 */
export function ResetPasswordForm({ onDone, onBack, initialEmail = "" }: Props) {
  const auth = useAuth();
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthField[]>([]);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const codeRef = useRef<TextInputInstance>(null);
  const newPasswordRef = useRef<TextInputInstance>(null);
  useAnnouncement(error ?? fieldErrors.email ?? fieldErrors.code ?? fieldErrors.newPassword);

  // A checked code's session never outlives the screen.
  const { endPasswordReset } = auth;
  useEffect(() => () => void endPasswordReset().catch(() => undefined), [endPasswordReset]);
  // Whether the screen is still here when a reset comes back: one that left doesn't navigate or say anything.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Typing in a field clears its own error, and the service's error when it's about that field (say, an expired
   * code); an error that isn't about a field (no connection) stays until the next try.
   */
  const edit = (field: Field, set: (value: string) => void) => (value: string) => {
    set(value);
    // After a failed try, the new password's line keeps saying what's still missing (the rules aren't shown before).
    if (field === "newPassword" && fieldErrors.newPassword && value) setFieldErrors((current) => ({ ...current, newPassword: passwordMissing(value) }));
    else if (fieldErrors[field]) setFieldErrors((current) => ({ ...current, [field]: undefined }));
    if (error && errorFields.includes(field)) clear();
  };

  function focusFirst(fields: readonly Field[], order: readonly Field[]) {
    const first = order.find((field) => fields.includes(field));
    const input = first === "email" ? emailRef : first === "code" ? codeRef : first === "newPassword" ? newPasswordRef : null;
    input?.current?.focus();
  }

  function clear() {
    setError(null);
    setErrorFields([]);
  }

  async function requestCode() {
    if (busy) return;
    clear();
    const invalid = { email: emailError(email) };
    setFieldErrors(invalid);
    if (invalid.email) return focusFirst(["email"], ["email"]);
    const address = email.trim();
    setBusy(true);
    try {
      await auth.requestPasswordReset(address);
      setEmail(address);
      setFieldErrors({});
      setStep("confirm");
    } catch (err) {
      const copy = resetRequestErrorCopy(err);
      setError(copy.message);
      setErrorFields(copy.fields);
      focusFirst(formFields(copy.fields), ["email"]);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (busy) return;
    clear();
    const invalid: Partial<Record<Field, string>> = {
      code: code.trim() ? undefined : "Enter the reset code",
      newPassword: newPassword ? passwordMissing(newPassword) : "Enter your new password",
    };
    setFieldErrors(invalid);
    const marked = (["code", "newPassword"] as const).filter((field) => invalid[field]);
    if (marked.length > 0) return focusFirst(marked, ["code", "newPassword"]);
    setBusy(true);
    try {
      await auth.confirmPasswordReset(email, code.trim(), newPassword);
      if (mounted.current) onDone();
    } catch (err) {
      if (!mounted.current) return;
      const copy = resetConfirmErrorCopy(err);
      setError(copy.message);
      setErrorFields(copy.fields);
      focusFirst(formFields(copy.fields), ["code", "newPassword"]);
    } finally {
      setBusy(false);
    }
  }

  const inForm = (field: Field) => (errorFields.includes(field) && error ? error : undefined);
  const formError = error ? (
    <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
      {error}
    </AppText>
  ) : null;

  if (step === "request") {
    return (
      <View style={styles.form}>
        <AppText tone="muted">We’ll email you a code to set a new password.</AppText>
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
          returnKeyType="send"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={() => void requestCode()}
          error={fieldErrors.email}
          formError={inForm("email")}
        />
        {formError}
        <Button label="Send reset code" busyLabel="Sending…" variant="signal" hug busy={busy} onPress={() => void requestCode()} />
        <TextLink label="Back to sign in" onPress={onBack} />
        <LegalNote lead="How we handle your details:" />
      </View>
    );
  }

  return (
    <View style={styles.form}>
      <AppText>Code sent to {email}.</AppText>
      <TextField
        ref={codeRef}
        label="Reset code"
        value={code}
        onChangeText={edit("code", setCode)}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        returnKeyType="next"
        onSubmitEditing={() => newPasswordRef.current?.focus()}
        submitBehavior="submit"
        error={fieldErrors.code}
        formError={inForm("code")}
      />
      <TextField
        ref={newPasswordRef}
        label="New password"
        value={newPassword}
        onChangeText={edit("newPassword", setNewPassword)}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        submitBehavior="blurAndSubmit"
        onSubmitEditing={() => void confirm()}
        error={fieldErrors.newPassword}
        formError={inForm("newPassword")}
      />
      {formError}
      <Button label="Reset password" busyLabel="Resetting…" variant="signal" hug busy={busy} onPress={() => void confirm()} />
      <TextLink
        label="Send a new code"
        role="button"
        disabled={busy}
        onPress={() => {
          if (busy) return;
          clear();
          setFieldErrors({});
          setCode("");
          setNewPassword("");
          setStep("request");
          void endPasswordReset().catch(() => undefined);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
});
