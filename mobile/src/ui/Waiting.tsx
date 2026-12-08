import { ActivityIndicator, StyleSheet, View } from "react-native";
import { brand } from "~/theme/tokens";

/** A black screen with a spinner: the fonts, or the door's session, are still loading. */
export function Waiting() {
  return (
    <View style={styles.waiting} accessibilityLabel="Loading" accessible>
      <ActivityIndicator color={brand.paper} />
    </View>
  );
}

const styles = StyleSheet.create({
  waiting: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: brand.ink },
});
