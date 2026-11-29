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
import { resetConfirmErrorCopy, resetRequestErrorCopy, type AuthField } from "./auth-errors";
import { useAuth } from "./AuthProvider";

type Field = "email" | "code" | "newPassword";

interface Props {
  /** The password is changed and the reset session ended: back to sign in. */
  onDone: () => void;
  onBack: () => void;
}

/** The web's rules (lib/auth/password-rules.ts, which checks them here too), in a sentence. */
const RULES_HELP = "Use 8 or more characters, with an uppercase letter, a lowercase letter and a number.";

/** The reset form's fields among an error's (a sign-in "password" isn't one of them). */
const formFields = (fields: readonly AuthField[]): Field[] => fields.filter((field): field is Field => field !== "password");

/**
 * Password reset by emailed code, the web's flow (components/auth/ForgotPasswordForm.tsx): send a code to the
 * address, then type the code and a new password. The code signs in for a moment, the password is set on that
 * session, and it's ended, so they sign in with the new one.
 */
export function ResetPasswordForm({ onDone, onBack }: Props) {
  const auth = useAuth();
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [email, setEmail] = useState("");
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
      newPassword: passwordError(newPassword, "Enter your new password"),
    };
    setFieldErrors(invalid);
    const marked = (["code", "newPassword"] as const).filter((field) => invalid[field]);
    if (marked.length > 0) return focusFirst(marked, ["code", "newPassword"]);
    setBusy(true);
    try {
      await auth.confirmPasswordReset(email, code.trim(), newPassword);
      onDone();
    } catch (err) {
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
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          returnKeyType="send"
          onSubmitEditing={() => void requestCode()}
          error={fieldErrors.email}
          formError={inForm("email")}
        />
        {formError}
        <Button label="Send reset code" busyLabel="Sending…" variant="signal" busy={busy} onPress={() => void requestCode()} />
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
        onChangeText={setCode}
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
        onChangeText={setNewPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={() => void confirm()}
        help={RULES_HELP}
        error={fieldErrors.newPassword}
        formError={inForm("newPassword")}
      />
      {formError}
      <Button label="Reset password" busyLabel="Resetting…" variant="signal" busy={busy} onPress={() => void confirm()} />
      <TextLink
        label="Send a new code"
        role="button"
        onPress={() => {
          clear();
          setFieldErrors({});
          setCode("");
          setStep("request");
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
});
