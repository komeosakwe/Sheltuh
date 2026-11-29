import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "./announce";
import { AppText } from "./AppText";
import { Button } from "./Button";

interface Props {
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
  /** An error: VoiceOver says it as soon as it shows. */
  alert?: boolean;
}

/** An empty, error or not-allowed state: a heading, a line and at most one action. */
export function StateMessage({ title, body, action, alert = false }: Props) {
  useAnnouncement(alert ? [title, body].filter(Boolean).join(". ") : null);
  return (
    <View
      style={styles.box}
      accessibilityLiveRegion={alert ? "assertive" : "polite"}
      accessibilityRole={alert ? "alert" : undefined}
    >
      <AppText variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {body ? <AppText tone="muted">{body}</AppText> : null}
      {action ? <Button label={action.label} onPress={action.onPress} variant="solid" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { rowGap: space(2), paddingVertical: space(2) },
});
