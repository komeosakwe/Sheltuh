import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { ApiError } from "~/api/client";
import { reportMember } from "~/api/people";
import { useApiClient } from "~/api/useApiClient";
import { PageAction, SettingsScreen } from "~/fan/account/SettingsScreen";
import type { ReportReason } from "~/shared";
import { brand, figma, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { ResultScreen } from "~/ui/ResultScreen";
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
/** H10's words, for a person rather than an event's host. Reports are read by admins only (app/api/reports). */
export const reportSentBody = (first: string) => `The Sheltüh team reviews every report within 2 days. ${first} won’t see your name.`;
const REPORT_FAILED = "Couldn’t send your report. Try again.";

/** Reporting a member, from U3, on App v8's report page (H9: a reason and anything to add), then its "sent" (H10). */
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
      },
      (error: unknown) => {
        setState("form");
        fail(error instanceof ApiError && error.status < 500 && error.message ? error.message : REPORT_FAILED);
      },
    );
  };

  // App v8 U3 uses the first name.
  const first = subject ? subject.name.split(" ")[0] || subject.name : "";
  if (subject && state === "sent") return <ResultScreen title="Thanks for telling us" body={reportSentBody(first)} action={{ label: "Done", onPress: back }} />;

  return (
    <SettingsScreen
      raised
      title={subject ? `Report ${first}` : "Report someone"}
      subtitle={subject?.name}
      onBack={back}
      action={
        subject ? (
          <PageAction>
            {failed ? (
              <AppText variant="fBodyS" tone="danger">
                {failed}
              </AppText>
            ) : null}
            <Button hug variant="signal" label="Send report" busy={state === "sending"} busyLabel="Sending…" onPress={send} />
          </PageAction>
        ) : undefined
      }
    >
      {!subject ? (
        // Restored here after the app was closed: who it was about isn't kept.
        <StateMessage title="Start again from their profile" action={{ label: "Back", onPress: back }} />
      ) : (
        <View style={styles.form}>
          <AppText variant="fTitleM" accessibilityRole="header">
            What’s wrong?
          </AppText>
          <View style={styles.reasons} accessibilityRole="radiogroup" accessibilityLabel="What’s wrong?">
            {REPORT_REASONS.map((option) => {
              const chosen = reason === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ checked: chosen }}
                  onPress={() => {
                    setReason(option.value);
                    setFailed(null);
                  }}
                  style={[styles.reason, chosen && styles.chosen]}
                >
                  <AppText variant="fBodyS" style={styles.reasonLabel}>
                    {option.label}
                  </AppText>
                  <View style={[styles.ring, chosen && styles.ringOn]}>{chosen ? <View style={styles.hole} /> : null}</View>
                </Pressable>
              );
            })}
          </View>
          <TextField subtle label="Tell us more (optional)" value={details} onChangeText={setDetails} multiline minHeight={87} help={over > 0 ? `${over} over` : undefined} />
          <TextLink label="How we use reports" hint="Opens our privacy policy in your browser" onPress={() => openSitePage(privacyUrl())} />
        </View>
      )}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
  reasons: { rowGap: space(1) },
  // H9's `App / Option`: 58 tall, radius 8, 16 in, the choice's ring at the right.
  reason: { minHeight: 58, flexDirection: "row", alignItems: "center", columnGap: space(2), paddingHorizontal: space(2), borderWidth: 1, borderRadius: radius.control, borderColor: figma.line },
  chosen: { borderColor: brand.signal },
  reasonLabel: { flex: 1 },
  ring: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: figma.line, alignItems: "center", justifyContent: "center" },
  ringOn: { borderColor: brand.signal, backgroundColor: brand.signal },
  hole: { width: 8, height: 8, borderRadius: 4, backgroundColor: figma.raised },
});
