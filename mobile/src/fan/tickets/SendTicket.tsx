import { useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View, type TextInputInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { cancelTransfer, sendTicket } from "~/api/transfers";
import type { CustomerOrder, CustomerTicketOffer } from "~/shared";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { emailError, nameFromEmail, refusalText, SEND_BODY } from "./send-words";

const SEND_FAILED = "Couldn’t send the ticket. Try again.";
const CANCEL_FAILED = "Couldn’t cancel the send. Try again.";

/**
 * Send a ticket (App v8 H11): their email, what happens next, and Send ticket. The API also needs a name for each side:
 * theirs is made from the email (nameFromEmail), the sender's is the order's. `onSent` gets the order as the server
 * has it now, and the name it went to.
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
  onSent: (order: CustomerOrder, name: string) => void;
  /** No answer came back, so it may have gone: the order is read again. */
  onUnsure: () => void;
}) {
  const [email, setEmail] = useState("");
  const [wrong, setWrong] = useState<string | undefined>(undefined);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<TextInputInstance>(null);

  const edit = (next: string) => {
    setEmail(next);
    setFailed(null);
    setSuggestion(null);
  };
  const showWrong = (text: string) => {
    setWrong(text);
    AccessibilityInfo.announceForAccessibility(text);
    input.current?.focus();
  };

  const send = async () => {
    if (busy) return;
    const invalid = emailError(email);
    if (invalid) {
      showWrong(invalid);
      return;
    }
    setWrong(undefined);
    setFailed(null);
    setBusy(true);
    const name = nameFromEmail(email);
    try {
      const { order } = await sendTicket(api, orderId, { ticket: ticketNumber, name, email: email.trim(), senderName });
      onSent(order, name);
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError) {
        const code = error.body?.code;
        const to = error.body?.suggestion;
        if ((code === "email_typo" || code === "email_no_mail") && typeof to === "string") setSuggestion(to);
        const field = code === "own_email" ? "That’s your own email" : error.fieldErrors?.email;
        if (field) {
          showWrong(field);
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
      <View>
        <TextField
          ref={input}
          label="Their email"
          minHeight={60}
          value={email}
          onChangeText={edit}
          error={wrong}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="send"
          onSubmitEditing={() => void send()}
        />
        {suggestion ? (
          <TextLink
            role="button"
            label={`Use ${suggestion}`}
            onPress={() => {
              edit(suggestion);
              setWrong(undefined);
            }}
          />
        ) : null}
      </View>
      <AppText variant="fBodyS" tone="muted">
        {SEND_BODY}
      </AppText>
      {failed ? (
        <AppText variant="fBodyS" tone="danger">
          {failed}
        </AppText>
      ) : null}
      <Button hug size="m" variant="signal" label="Send ticket" busy={busy} busyLabel="Sending…" onPress={() => void send()} />
      <TextLink label="How we use their details" hint="Opens our privacy policy in your browser" onPress={() => openSitePage(privacyUrl())} />
    </View>
  );
}

/**
 * "Waiting" on a ticket that's been sent and not yet accepted (H12: "it shows “Waiting” in your wallet, and you can
 * cancel the send"): under the ticket in the wallet, with Cancel the send.
 */
export function WaitingToAccept({
  api,
  orderId,
  offer,
  onCancelled,
  onUnsure,
}: {
  api: ApiClient;
  orderId: string;
  offer: CustomerTicketOffer;
  onCancelled: (order: CustomerOrder) => void;
  onUnsure: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { transferId } = offer;
  const name = offer.toName ?? "them";
  const cancel = (id: string) => {
    setBusy(true);
    setFailed(null);
    cancelTransfer(api, orderId, id).then(
      ({ order }) => {
        announceQueued("Send cancelled");
        onCancelled(order);
      },
      (error: unknown) => {
        const text = refusalText(error, CANCEL_FAILED);
        setBusy(false);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
        // Accepted, lapsed or unknown by now: what's shown may be out of date.
        onUnsure();
      },
    );
  };
  return (
    <View testID="waiting-to-accept" style={styles.waiting}>
      <AppText variant="fMono" tone="muted" style={styles.centred}>
        {`Waiting for ${name} to accept`}
      </AppText>
      {failed ? (
        <AppText variant="fBodyS" tone="danger" style={styles.centred}>
          {failed}
        </AppText>
      ) : null}
      {offer.canCancel && transferId ? (
        <Button hug size="s" variant="outline" label="Cancel the send" hint={`${name} can’t accept it any more`} busy={busy} busyLabel="Cancelling…" onPress={() => cancel(transferId)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { rowGap: space(2) },
  waiting: { alignItems: "center", rowGap: space(1) },
  centred: { textAlign: "center" },
});
