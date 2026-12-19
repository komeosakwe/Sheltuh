import { useRef, type RefObject } from "react";
import type { HostInstance, PressableInstance } from "react-native";
import { Button } from "~/ui/Button";

/**
 * App v8's `App / Going button`: off, an outline "I’m going"; on, orange with a tick, "Going". An S (32) button in the
 * event page's going row. Named with the event ("I’m going to {title}"), "Going" hinted "Undoes it".
 */
export function GoingButton({ going, busy, title, onPress }: { going: boolean; busy: boolean; title: string; onPress: (opener: RefObject<HostInstance | null>) => void }) {
  const self = useRef<PressableInstance>(null);
  return (
    <Button
      ref={self}
      size="s"
      hug
      variant={going ? "signal" : "outline"}
      icon={going ? "check" : undefined}
      label={going ? "Going" : "I’m going"}
      accessibilityLabel={going ? `Going to ${title}` : `I’m going to ${title}`}
      hint={going ? "Undoes it" : undefined}
      pending={busy}
      onPress={() => onPress(self)}
    />
  );
}
