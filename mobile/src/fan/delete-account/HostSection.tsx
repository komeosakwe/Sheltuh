import { useEffect, useRef, useState, type Ref } from "react";
import { StyleSheet, View, type PressableInstance, type TextInstance, type ViewInstance } from "react-native";
import { AccountDeletionError, cancelAccountDeletion, requestAccountDeletion } from "~/api/account";
import { OFFLINE_MESSAGE, type ApiClient } from "~/api/client";
import type { AccountDeletionRequestState } from "~/shared";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { TextLink } from "~/ui/TextLink";
import { ErrorLine, RuledBlock, Section } from "./parts";
import {
  CANCEL_FAILED,
  CANCEL_TRY_AGAIN,
  HOST_CAN_CANCEL,
  HOST_EMAIL_INSTEAD,
  HOST_WHY,
  hostHeading,
  hostHow,
  OPEN_REQUEST_HEADING,
  OPEN_REQUEST_NOTE,
  REQUEST_CANCELLED,
  REQUEST_FAILED,
  REQUEST_SENT,
  REQUEST_TOO_MANY,
  REQUEST_TRY_AGAIN,
  REQUEST_UNAVAILABLE,
  requestedLines,
  SUPPORT_LINK,
} from "./words";

/** What the screen does about a refusal that isn't this section's to show. */
export type HostRefusal = "delete-instead" | "admin" | "signed-out";

interface Props {
  api: ApiClient | null;
  /** GET /api/me/account-deletion's `host` (absent: an older server; the request is still offered). */
  host: { name: string; requestedAt: string | null } | undefined;
  /** When the open request was made (null: none open). */
  requestedAt: string | null;
  /** The account's email (empty: none to name). */
  email: string;
  /** For moving focus to the section's heading (after a 409 `host_account` from the deletion). */
  headingRef: Ref<TextInstance>;
  /** A request made or cancelled: the screen shows the new `requestedAt`. */
  onChanged: (state: AccountDeletionRequestState) => void;
  /**
   * Refused in a way that changes the screen: the account isn't a host any more (`delete-instead`) or is an admin
   * (the screen reads the account again), or a 401 (the screen re-checks the session). Resolves to whether the screen
   * dealt with it; false: this section says its own failure line.
   */
  onRefused: (refusal: HostRefusal) => Promise<boolean>;
  /** Opens the support email (the fallback). */
  onEmailSupport: () => void;
}

type Busy = "request" | "cancel" | null;

/**
 * A host request's actions (POST /api/me/account-deletion, and …/cancel), one at a time: busy and error state, and
 * the refusals that change the screen handed to `onRefused`. `onDone` gets the new state once the screen shows it.
 */
function useHostRequest(
  api: ApiClient | null,
  { onChanged, onRefused, onDone }: { onChanged: (state: AccountDeletionRequestState) => void; onRefused: (refusal: HostRefusal) => Promise<boolean>; onDone: (state: AccountDeletionRequestState) => void },
) {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const underWay = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  async function send(kind: "request" | "cancel") {
    if (underWay.current) return;
    underWay.current = true;
    setError(null);
    setBusy(kind);
    try {
      if (!api) throw new AccountDeletionError("failed", OFFLINE_MESSAGE, 0);
      const state = await (kind === "request" ? requestAccountDeletion(api) : cancelAccountDeletion(api));
      if (!live.current) return;
      onChanged(state);
      onDone(state);
    } catch (caught) {
      const failure = caught instanceof AccountDeletionError ? caught : new AccountDeletionError("failed", String(caught), 0);
      const failed = kind === "request" ? REQUEST_FAILED : CANCEL_FAILED;
      if (failure.kind === "delete-instead" || failure.kind === "admin" || failure.kind === "signed-out") {
        const dealt = await onRefused(failure.kind);
        if (!dealt && live.current) setError(failed);
        return;
      }
      if (!live.current) return;
      if (failure.kind === "rate-limited") setError(REQUEST_TOO_MANY);
      else if (failure.kind === "unavailable") setError(REQUEST_UNAVAILABLE);
      else if (failure.kind === "try-again") setError(kind === "request" ? REQUEST_TRY_AGAIN : CANCEL_TRY_AGAIN);
      else setError(failed);
    } finally {
      underWay.current = false;
      if (live.current) setBusy(null);
    }
  }

  return { busy, error, send };
}

/** An open request: a ruled block (focusable as one) with when it was made and when we'll reply by, then Cancel request. */
function RequestedBlock({
  requestedAt,
  hostPage,
  blockRef,
  cancelling,
  onCancel,
}: {
  requestedAt: string;
  hostPage: boolean;
  blockRef?: Ref<ViewInstance>;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const requested = requestedLines(requestedAt, hostPage);
  return (
    <>
      <RuledBlock>
        <View ref={blockRef} accessible style={styles.requested}>
          <AppText variant="itemTitle">{requested.title}</AppText>
          <AppText>{requested.body}</AppText>
        </View>
      </RuledBlock>
      <View style={styles.button}>
        <Button variant="outline" label="Cancel request" busy={cancelling} busyLabel="Cancelling…" onPress={onCancel} />
      </View>
    </>
  );
}

/**
 * Host mode's own section (docs/design/account-deletion.md §5.6 "Host mode", the web's State F): why a host can't delete
 * their own account and when support replies, then "Request deletion" (POST /api/me/account-deletion; no Alert first, it can be cancelled), or,
 * once requested, when it was and when we'll reply by, and "Cancel request". Each result is said after focus moves to
 * what replaced the button. Emailing support stays as a fallback.
 */
export function HostSection({ api, host, requestedAt, email, headingRef, onChanged, onRefused, onEmailSupport }: Props) {
  // Where focus goes once the result has rendered: a new object per result, so each is acted on once.
  const [focusRequest, setFocusRequest] = useState<{ target: "requested" | "request" } | null>(null);
  const requestRef = useRef<PressableInstance>(null);
  const requestedRef = useRef<ViewInstance>(null);
  const { busy, error, send } = useHostRequest(api, {
    onChanged,
    onRefused,
    onDone: (state) => setFocusRequest({ target: state.requestedAt === null ? "request" : "requested" }),
  });

  useEffect(() => {
    if (!focusRequest) return;
    return focusRequest.target === "requested"
      ? focusOn(requestedRef, () => announceQueued(REQUEST_SENT))
      : focusOn(requestRef, () => announceQueued(REQUEST_CANCELLED));
  }, [focusRequest]);

  return (
    <Section title={hostHeading(host?.name)} titleRef={headingRef}>
      <AppText>{HOST_WHY}</AppText>
      <AppText>{hostHow(host?.name, email)}</AppText>
      <View style={styles.action}>
        {requestedAt !== null ? (
          <RequestedBlock requestedAt={requestedAt} hostPage blockRef={requestedRef} cancelling={busy === "cancel"} onCancel={() => void send("cancel")} />
        ) : (
          <>
            <AppText>{HOST_CAN_CANCEL}</AppText>
            <View style={styles.button}>
              <Button
                ref={requestRef}
                variant="danger"
                label="Request deletion"
                busy={busy === "request"}
                busyLabel="Sending…"
                onPress={() => void send("request")}
              />
            </View>
          </>
        )}
        <View style={error ? styles.errorUnder : null}>
          <ErrorLine message={error} testID="host-error" />
        </View>
      </View>
      <View style={styles.support}>
        <AppText variant="bodyS" tone="muted">
          {HOST_EMAIL_INSTEAD}
        </AppText>
        <TextLink label={SUPPORT_LINK} hint="Opens your email app" onPress={onEmailSupport} />
      </View>
    </Section>
  );
}

/**
 * Delete mode with a request still open (AccountDeletionState.requestedAt): support has closed the host page but not
 * yet the account. Shows the request, with Cancel request (as host mode's), above the usual deletion; once cancelled
 * it goes, and `onCancelled` moves focus on (and says so).
 */
export function OpenRequest({
  api,
  requestedAt,
  onChanged,
  onRefused,
  onCancelled,
}: {
  api: ApiClient | null;
  requestedAt: string;
  onChanged: (state: AccountDeletionRequestState) => void;
  onRefused: (refusal: HostRefusal) => Promise<boolean>;
  onCancelled: () => void;
}) {
  const { busy, error, send } = useHostRequest(api, { onChanged, onRefused, onDone: onCancelled });
  return (
    <Section title={OPEN_REQUEST_HEADING}>
      <AppText>{OPEN_REQUEST_NOTE}</AppText>
      <View style={styles.action}>
        <RequestedBlock requestedAt={requestedAt} hostPage={false} cancelling={busy === "cancel"} onCancel={() => void send("cancel")} />
        <View style={error ? styles.errorUnder : null}>
          <ErrorLine message={error} testID="open-request-error" />
        </View>
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  // 24 under the paragraphs (the section's own 8, and 16 more).
  action: { marginTop: space(2) },
  requested: { rowGap: space(1) },
  button: { marginTop: space(1.5) },
  errorUnder: { marginTop: space(1) },
  support: { marginTop: space(2) },
});
