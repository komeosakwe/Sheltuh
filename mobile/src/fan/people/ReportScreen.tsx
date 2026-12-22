import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { ApiError } from "~/api/client";
import { reportMember } from "~/api/people";
import { useApiClient } from "~/api/useApiClient";
import { SettingsScreen } from "~/fan/account/SettingsScreen";
import type { ReportReason } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Chip } from "~/ui/Chip";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { peopleStore } from "./people-store";

/** The website's reasons, in its order (components/messages/ReportDialog.tsx). */
export const REPORT_REASONS: readonly { value: ReportReason; label: string }[] = [
  { value: "harassment", label: "Harassment or bullying" },
  { value: "spam", label: "Spam or a scam" },
  { value: "inappropriate", label: "Sexual or offensive content" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "other", label: "Something else" },
];
export const DETAILS_MAX = 1000;
export const REASON_ERROR = "Choose a reason.";
const REPORT_FAILED = "Couldn’t send your report. Try again.";

/** Reporting a member (App v8 U3): a reason, anything to add, and what happens with it. */
export function ReportScreen() {
  const api = useApiClient();
  const router = useRouter();
  const [subject] = useState(() => peopleStore.subject());
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [state, setState] = useState<"form" | "sending" | "sent">("form");
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const fail = (text: string) => {
    setFailed(text);
    AccessibilityInfo.announceForAccessibility(text);
  };
  const over = Array.from(details.trim()).length - DETAILS_MAX;

  const send = () => {
    if (!api || !subject || state === "sending") return;
    if (!reason) return fail(REASON_ERROR);
    if (over > 0) return fail(`Your details are ${over} characters too long.`);
    setFailed(null);
    setState("sending");
    const words = details.trim();
    reportMember(api, subject.target, { reason, ...(words ? { details: words } : {}) }).then(
      () => {
        setState("sent");
        AccessibilityInfo.announceForAccessibility("Report sent");
      },
      (error: unknown) => {
        setState("form");
        fail(error instanceof ApiError && error.status < 500 && error.message ? error.message : REPORT_FAILED);
      },
    );
  };

  return (
    <SettingsScreen title={subject ? `Report ${subject.name}` : "Report someone"} onBack={back}>
      {!subject ? (
        // Restored here after the app was closed: who it was about isn't kept.
        <StateMessage title="Start again from their profile" action={{ label: "Back", onPress: back }} />
      ) : state === "sent" ? (
        <StateMessage title="Report sent" body="Thanks. Our team will take a look." action={{ label: "Done", onPress: back }} />
      ) : (
        <View style={styles.form}>
          <AppText variant="fBodyS" tone="muted">
            {`We keep a copy of ${subject.name}’s profile with your report so our team can review it. We won’t tell them. If someone is in danger right now, call 000.`}
          </AppText>
          <View style={styles.reasons} accessibilityRole="radiogroup" accessibilityLabel="What’s the problem?">
            <AppText variant="fH4">What’s the problem?</AppText>
            {REPORT_REASONS.map((option) => (
              <Chip
                key={option.value}
                kind="option"
                label={option.label}
                selected={reason === option.value}
                onPress={() => {
                  setReason(option.value);
                  setFailed(null);
                }}
              />
            ))}
          </View>
          <TextField label="Details (optional)" value={details} onChangeText={setDetails} multiline minHeight={81} help={over > 0 ? `${over} over` : undefined} />
          {failed ? (
            <AppText variant="fBodyS" tone="danger">
              {failed}
            </AppText>
          ) : null}
          <Button hug size="m" variant="signal" label="Send report" busy={state === "sending"} busyLabel="Sending…" onPress={send} />
          <TextLink label="How we use reports" hint="Opens our privacy policy in your browser" onPress={() => openSitePage(privacyUrl())} />
        </View>
      )}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
  reasons: { alignItems: "flex-start", rowGap: space(1) },
});
