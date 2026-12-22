import { useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View, type TextInputInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { cancelTransfer, sendTicket } from "~/api/transfers";
import { formatDayTime, type CustomerOrder, type CustomerTicketOffer } from "~/shared";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { refusalText, SEND_BODY, sendErrors, type SendErrors, type SendFields } from "./send-words";

const SEND_FAILED = "Couldn’t send the ticket. Try again.";
const TAKE_BACK_FAILED = "Couldn’t take it back. Try again.";

/**
 * Send a ticket (App v8 H11): who to, their email, and the sender's own name (shown to them; the API needs it).
 * `onSent` gets the order as the server has it now.
 */
export function SendTicketForm({
  api,
  orderId,
  ticketNumber,
  senderName,
  onSent,
  onUnsure,
}: {
  api: ApiClient;
  orderId: string;
  ticketNumber: number;
  senderName: string;
  onSent: (order: CustomerOrder) => void;
  /** No answer came back, so it may have gone: the order is read again. */
  onUnsure: () => void;
}) {
  const [fields, setFields] = useState<SendFields>({ name: "", email: "", senderName });
  const [errors, setErrors] = useState<SendErrors>({});
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputs = useRef<Partial<Record<keyof SendFields, TextInputInstance | null>>>({});

  const edit = (change: Partial<SendFields>) => {
    setFields((current) => ({ ...current, ...change }));
    setFailed(null);
    if (change.email !== undefined) setSuggestion(null);
  };
  const showErrors = (next: SendErrors) => {
    setErrors(next);
    const first = (["name", "email", "senderName"] as const).find((field) => next[field]);
    if (!first) return;
    AccessibilityInfo.announceForAccessibility(next[first] ?? "");
    inputs.current[first]?.focus();
  };

  const send = async () => {
    if (busy) return;
    const wrong = sendErrors(fields);
    if (Object.keys(wrong).length > 0) {
      showErrors(wrong);
      return;
    }
    setErrors({});
    setFailed(null);
    setBusy(true);
    const name = fields.name.trim();
    try {
      const { order } = await sendTicket(api, orderId, { ticket: ticketNumber, name, email: fields.email.trim(), senderName: fields.senderName.trim() });
      announceQueued(`Sent to ${name}`);
      onSent(order);
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError) {
        const code = error.body?.code;
        const own = code === "own_email" ? "That’s your own email" : undefined;
        const { name: nameError, email, senderName: senderError } = error.fieldErrors ?? {};
        const to = error.body?.suggestion;
        if ((code === "email_typo" || code === "email_no_mail") && typeof to === "string") setSuggestion(to);
        if (own || nameError || email || senderError) {
          showErrors({ name: nameError, email: own ?? email, senderName: senderError });
          return;
        }
        if (error.status === 0 || error.status >= 500) onUnsure();
      }
      const text = refusalText(error, SEND_FAILED);
      setFailed(text);
      AccessibilityInfo.announceForAccessibility(text);
    }
  };

  return (
    <View style={styles.page}>
      <AppText variant="fBodyS" tone="muted">
        {SEND_BODY}
      </AppText>
      <TextField
        ref={(input) => {
          inputs.current.name = input;
        }}
        label="Their name"
        value={fields.name}
        onChangeText={(name) => edit({ name })}
        error={errors.name}
        autoComplete="off"
        returnKeyType="next"
        onSubmitEditing={() => inputs.current.email?.focus()}
      />
      <View>
        <TextField
          ref={(input) => {
            inputs.current.email = input;
          }}
          label="Their email"
          value={fields.email}
          onChangeText={(email) => edit({ email })}
          error={errors.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="next"
          onSubmitEditing={() => inputs.current.senderName?.focus()}
        />
        {suggestion ? (
          <TextLink
            role="button"
            label={`Use ${suggestion}`}
            onPress={() => {
              edit({ email: suggestion });
              setErrors((current) => ({ ...current, email: undefined }));
            }}
          />
        ) : null}
      </View>
      <TextField
        ref={(input) => {
          inputs.current.senderName = input;
        }}
        label="Your name"
        help="Shown to them, so they know it’s from you."
        value={fields.senderName}
        onChangeText={(value) => edit({ senderName: value })}
        error={errors.senderName}
        autoComplete="name"
        textContentType="name"
        returnKeyType="done"
      />
      {failed ? (
        <AppText variant="fBodyS" tone="danger">
          {failed}
        </AppText>
      ) : null}
      <Button variant="signal" label="Send ticket" busy={busy} busyLabel="Sending…" onPress={() => void send()} />
      <TextLink label="How we use their details" hint="Opens our privacy policy in your browser" onPress={() => openSitePage(privacyUrl())} />
    </View>
  );
}

/** A ticket waiting to be accepted (App v8 H12): who it went to, when the offer ends, and taking it back. */
export function TicketOnOffer({
  api,
  orderId,
  offer,
  now,
  onTakenBack,
  onUnsure,
}: {
  api: ApiClient;
  orderId: string;
  offer: CustomerTicketOffer;
  now: Date;
  onTakenBack: (order: CustomerOrder) => void;
  onUnsure: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { transferId } = offer;
  const name = offer.toName ?? "them";
  const takeBack = (id: string) => {
    setBusy(true);
    setFailed(null);
    cancelTransfer(api, orderId, id).then(
      ({ order }) => {
        announceQueued("Ticket taken back");
        onTakenBack(order);
      },
      (error: unknown) => {
        const text = refusalText(error, TAKE_BACK_FAILED);
        setBusy(false);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
        // Accepted, lapsed or unknown by now: what's shown may be out of date.
        onUnsure();
      },
    );
  };
  return (
    <View style={styles.page}>
      <AppText variant="fBodyM">{`Waiting for ${name} to accept.`}</AppText>
      <AppText variant="fBodyS" tone="muted">
        {[
          offer.toMaskedEmail ? `We emailed ${offer.toMaskedEmail}.` : null,
          `They have until ${formatDayTime(offer.expiresAt, now)}. Until they accept, your copy still works.`,
        ]
          .filter(Boolean)
          .join(" ")}
      </AppText>
      {failed ? (
        <AppText variant="fBodyS" tone="danger">
          {failed}
        </AppText>
      ) : null}
      {offer.canCancel && transferId ? (
        <Button variant="outline" label="Take it back" hint={`${name} can’t accept it any more`} busy={busy} busyLabel="Taking it back…" onPress={() => takeBack(transferId)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ page: { rowGap: space(2) } });
